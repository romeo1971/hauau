import {privateChatDeadline} from './avatarPublication';
import {AnswerScope, readableScope, scopeKey} from './preparedContent';
import * as preparedAdmin from 'firebase-admin';
import {createHash,randomUUID} from 'node:crypto';
/// Pinecone Service für RAG-System
/// Stand: 04.09.2025 - Vektordatenbank für KI-Avatar Training

import { Errors, Pinecone } from '@pinecone-database/pinecone';
import {visibleAvatarMemory} from './memorySourceVisibility';
import {HttpsError} from 'firebase-functions/v2/https';

interface ApprovedFactMetadata {
  type: 'approved_fact';
  fact_id: string;
  user_id: string;
  avatar_id: string;
  text: string;
  created_at: number;
  source: 'fact_review';
}

export interface DocumentMetadata {
  doc_id?: string;
  chunk_index?: number;
  type: 'image' | 'video' | 'text' | 'audio';
  userId: string;
  uploadDate: string;
  originalFileName: string;
  contentType: string;
  size: number;
  description?: string;
  tags?: string[];
  personaRevision?: string;
}

export interface DocumentVector {
  id: string;
  score?: number;
  values: number[];
  metadata: DocumentMetadata;
}

export class PineconeService {
  private pinecone: Pinecone;
  private indexName: string;
  private embeddingDim: number;

  constructor() {
    // Pinecone initialisieren
    this.pinecone = new Pinecone({
      apiKey: process.env.PINECONE_API_KEY!.trim(),
    });

    // PYTHON-KOMPATIBILITÄT: Nutze gleichen Index wie Python-Backend
    this.indexName = process.env.PINECONE_INDEX || 'avatars-index';
    this.embeddingDim = Number(process.env.EMB_DIM || 1536);
    if (!Number.isSafeInteger(this.embeddingDim) || this.embeddingDim <= 0) {
      throw new Error('Invalid embedding dimension');
    }
  }

  /// Initialisiert den Pinecone Index
  async initializeIndex(): Promise<void> {
    await this.ensureIndexExists(this.indexName);
  }

  /// Wartet bis ein Index bereit ist
  private async waitForIndexReady(indexName: string): Promise<void> {
    const maxRetries = 30;
    let retries = 0;

    while (retries < maxRetries) {
      try {
        const index = this.pinecone.index(indexName);
        const stats = await index.describeIndexStats();
        
        if (stats.totalRecordCount !== undefined) {
          console.log('Pinecone index is ready');
          return;
        }
      } catch (error) {
        console.log(`Waiting for index to be ready... (${retries + 1}/${maxRetries})`);
      }

      retries++;
      await new Promise(resolve => setTimeout(resolve, 2000));
    }

    throw new Error('Pinecone index did not become ready in time');
  }

  /// Generiert Embeddings für Text
  async generateTextEmbedding(text: string): Promise<number[]> {
    return (await this.generateTextEmbeddings([text]))[0];
  }

  async generateTextEmbeddings(texts: string[]): Promise<number[][]> {
    try {
      const apiKey = process.env.MISTRAL_API_KEY?.trim();
      const model = process.env.MISTRAL_EMBED_MODEL || 'mistral-embed';
      if (!apiKey) {
        throw new Error('MISTRAL_API_KEY ist nicht gesetzt');
      }

      const r = await fetch(
        'https://api.mistral.ai/v1/embeddings',
        {
          method: 'POST',
          signal: AbortSignal.timeout(15_000),
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            input: texts,
          }),
        },
      );

      if (!r.ok) {
        throw new Error(`Mistral embeddings failed (HTTP ${r.status})`);
      }

      const j = await (r as any).json();
      if (!Array.isArray(j.data) || j.data.length !== texts.length) {
        throw new Error('Incomplete embedding response');
      }
      const ordered: number[][] = [];
      for (const row of j.data) {
        const index = row.index ?? (texts.length === 1 ? 0 : -1);
        const vec = row.embedding;
        if (!Number.isInteger(index) || index < 0 || index >= texts.length || ordered[index] ||
            !Array.isArray(vec) || !vec.length || !vec.every(Number.isFinite) || !vec.some(value => value !== 0)) {
          throw new Error('Invalid text embedding');
        }
        const values = vec.slice(0, this.embeddingDim);
        ordered[index] = values.concat(Array(this.embeddingDim - values.length).fill(0));
      }
      return ordered;
    } catch (error) {
      console.warn('Embedding request failed');
      throw error;
    }
  }

  /// Generiert Embeddings für Bild (über Beschreibung)
  async generateImageEmbedding(imageDescription: string): Promise<number[]> {
    // Für Bilder verwenden wir die Beschreibung als Text-Embedding
    return this.generateTextEmbedding(imageDescription);
  }

  /// Generiert Embeddings für Video (über Beschreibung)
  async generateVideoEmbedding(videoDescription: string): Promise<number[]> {
    // Für Videos verwenden wir die Beschreibung als Text-Embedding
    return this.generateTextEmbedding(videoDescription);
  }

  /// Speichert Dokument mit explizitem Index-Namen (für per-avatar Indizes)
  async storeDocumentWithIndex(
    indexName: string,
    documentId: string,
    content: string,
    metadata: DocumentMetadata | ApprovedFactMetadata,
    namespace?: string
  ): Promise<void> {
    try {
      // Sicherstellen dass Index existiert
      await this.ensureIndexExists(indexName);

      const index = this.pinecone.index(indexName);
      
      // Embedding generieren basierend auf Content-Typ
      let embedding: number[];
      if (metadata.type === 'text') {
        embedding = await this.generateTextEmbedding(content);
      } else if (metadata.type === 'image') {
        embedding = await this.generateImageEmbedding(content);
      } else if (metadata.type === 'video') {
        embedding = await this.generateVideoEmbedding(content);
      } else {
        embedding = await this.generateTextEmbedding(content);
      }

      // Vektor in Pinecone speichern (mit Namespace-Support)
      if (namespace) {
        await index.namespace(namespace).upsert([
          {
            id: documentId,
            values: embedding,
            metadata: metadata as Record<string, any>,
          },
        ]);
      } else {
        await index.upsert([
          {
            id: documentId,
            values: embedding,
            metadata: metadata as Record<string, any>,
          },
        ]);
      }

    } catch (error) {
      console.error('Document storage failed');
      throw error;
    }
  }

  async deleteFactVector(index: string, namespace: string, id: string): Promise<void> {
    try {
      await this.pinecone.index(index).namespace(namespace).deleteOne(id);
    } catch (error) {
      if (!(error instanceof Errors.PineconeNotFoundError)) throw error;
    }
  }

  /// Speichert Dokument im Pinecone Index (nutzt this.indexName)
  async storeDocument(
    documentId: string,
    content: string,
    metadata: DocumentMetadata,
    namespace?: string
  ): Promise<void> {
    return this.storeDocumentWithIndex(this.indexName, documentId, content, metadata, namespace);
  }

  /// Stellt sicher dass ein Index existiert (idempotent)
  private async ensureIndexExists(indexName: string, names?: Set<string>): Promise<void> {
    try {
      const available = names ?? await this.indexNames();
      const indexExists = available.has(indexName);

      if (!indexExists) {
        console.log('Creating Pinecone index');
        await this.pinecone.createIndex({
          name: indexName,
          dimension: this.embeddingDim,
          metric: 'cosine',
          spec: {
            serverless: {
              cloud: 'aws',
              region: 'us-east-1',
            },
          },
        });
        await this.waitForIndexReady(indexName);
      }
    } catch (error) {
      console.error('Pinecone index initialization failed');
      throw error;
    }
  }

  async indexNames(): Promise<Set<string>> {
    const list = await this.pinecone.listIndexes();
    if (!Array.isArray(list.indexes) || list.indexes.some(index => !index?.name)) throw Error('Memory index list incomplete');
    return new Set(list.indexes.map(index => index.name));
  }

  private personaMarker(index:string) {
    return preparedAdmin.firestore().doc('accountErasures/global/imports/personas-'+index);
  }

  // An explicit admin import replaces exactly the tagged persona set, never
  // other documents in the global namespace. Stage under immutable IDs so
  // an interrupted upload leaves the last complete set readable.
  async replacePersonas(rows:{documentId:string;content:string;tags:string[]}[], seconds:number) {
    if (!Array.isArray(rows) || rows.some(row=>typeof row?.documentId!=='string' ||
      !/^[\w.-]+\.txt#\d+$/.test(row.documentId) || typeof row.content!=='string' || !row.content.trim() ||
      !Array.isArray(row.tags) || !row.tags.includes('scope:global_base') || row.tags.some(tag=>typeof tag!=='string')) ||
      new Set(rows.map(row=>row.documentId)).size!==rows.length) throw new HttpsError('invalid-argument','Invalid persona set.');
    const index=process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data';
    const ref=this.personaMarker(index), writer=randomUUID();
    const version=createHash('sha256').update(JSON.stringify([this.embeddingDim,process.env.MISTRAL_EMBED_MODEL,
      rows.map(row=>[row.documentId,row.content,row.tags])])).digest('hex');
    const alreadyActive=await ref.firestore.runTransaction(async tx=>{
      const current=await tx.get(ref);
      if(current.get('until')>Date.now())throw new HttpsError('aborted','Persona import pending.');
      tx.set(ref,{writer,until:Date.now()+seconds*1000},{merge:true});
      return current.get('active')===version;
    });
    try {
      await this.ensureIndexExists(index);
      const target=this.pinecone.index(index).namespace('global');
      if (!alreadyActive) {
        for(let i=0;i<rows.length;i+=8){
          const batch=rows.slice(i,i+8), vectors=await this.generateTextEmbeddings(batch.map(row=>row.content));
          await target.upsert(batch.map(({documentId,content,tags},j)=>({
            id:version+':'+documentId,values:vectors[j],
            metadata:{type:'text',userId:'global',tags,personaRevision:version,description:content,
              originalFileName:documentId.split('#')[0],uploadDate:new Date().toISOString(),contentType:'text/plain',size:content.length},
          })));
        }
      }
      await ref.firestore.runTransaction(async tx=>{
        const current=await tx.get(ref);
        if(current.get('writer')!==writer || current.get('until')<=Date.now())throw Error('Persona import expired');
        tx.update(ref,{active:version});
      });
      await target.deleteMany({$and:[{userId:{$eq:'global'}},{tags:{$in:['scope:global_base']}},
        {$or:[{personaRevision:{$exists:false}},{personaRevision:{$ne:version}}]}]});
    } finally {
      await ref.firestore.runTransaction(async tx=>{
        if((await tx.get(ref)).get('writer')===writer)tx.update(ref,{until:0});
      });
    }
  }

  private async queryNamespace(indexName: string, namespace: string, vector: number[], topK: number): Promise<DocumentVector[]> {
    const shared=namespace==='global';
    const active=shared ? (await this.personaMarker(indexName).get()).get('active') : undefined;
    // Prior to the first complete import keep legacy rows, but never expose
    // staged ones. Check hits again while the provider converges on deletes.
    const filter=active ? {$or:[{tags:{$exists:false}},{tags:{$nin:['scope:global_base']}},
      {personaRevision:{$eq:active}}]} : {personaRevision:{$exists:false}};
    const result = await this.pinecone.index(indexName).namespace(namespace).query({
      vector, topK, includeMetadata: true,
      ...(shared && {filter}),
    });
    if (!Array.isArray(result.matches)) throw Error('Invalid memory response');
    return result.matches.filter(match=>{
      const meta=match.metadata;
      if(!shared || !meta?.personaRevision && !(Array.isArray(meta?.tags) && meta.tags.includes('scope:global_base')))return true;
      return meta?.personaRevision===active;
    }).map(match => ({
      id: match.id, score: match.score, values: match.values ?? [], metadata: match.metadata as unknown as DocumentMetadata,
    }));
  }

  async memoryNamespace(uid:string, avatarId:string) {
    await this.ensureIndexExists(this.indexName);
    return this.pinecone.index(this.indexName).namespace(uid+'_'+avatarId);
  }

  private async personalMemory(names:Set<string>, uid:string, avatar:string|undefined, vector:number[], topK:number, onPartial?:()=>void) {
    if (!avatar) return this.queryNamespace(this.indexName, uid, vector, topK);
    const part = (s:string) => s.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 24);
    const historical = [this.indexName,part(uid),part(avatar)].join('-').slice(0,45);
    const indexes = new Set([this.indexName,historical,process.env.PINECONE_INDEX || 'sunriza',
      process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data']);
    const targets = [...indexes].filter(name => names.has(name));
    const pages = await Promise.all(targets.map(name =>
      this.queryNamespace(name, uid+'_'+avatar, vector, topK)));
    if (!pages.length) throw Error('No memory index available');
    if (pages.length < indexes.size) {
      onPartial?.();
      console.warn('Memory search partial: index not found');
    }
    const origins = new Map<DocumentVector,string>();
    pages.forEach((page,i) => page.forEach(row => origins.set(row,targets[i])));
    const visible = await visibleAvatarMemory(uid, avatar, pages.flat(), origins);
    const ids = new Set<string>(), chunks = new Set<string>();
    return visible.sort((a,b) => (b.score || 0) - (a.score || 0))
      .filter(row => {
        if (ids.has(row.id)) return false;
        const doc = row.metadata?.doc_id, part = row.metadata?.chunk_index;
        if (typeof doc === 'string' && doc && typeof part === 'number' && Number.isSafeInteger(part) && part >= 0) {
          const key = JSON.stringify([doc,part]);
          if (chunks.has(key)) return false;
          chunks.add(key);
        }
        ids.add(row.id);
        return true;
      }).slice(0,topK);
  }

  async preparedMatches(avatarId: string, uid: string, vector: number[], scope: AnswerScope | null = null, offset = 0): Promise<DocumentVector[]> {
    const db = preparedAdmin.firestore(), ref = db.collection('avatars').doc(avatarId);
    const ns = this.pinecone.index(this.indexName).namespace('prepared/v1/'+avatarId);
    // The timeline supplies context, but a fan can also ask about another offer.
    const result = await ns.query({vector,topK:8,includeMetadata:true});
    const preferred = scope ? scopeKey(scope) : null;
    const rank = (match: typeof result.matches[number]) =>
      (match.score ?? 0) + (preferred && match.metadata?.scopeKey === preferred ? 0.02 : 0);
    const matches = [...result.matches].sort((a,b) => rank(b) - rank(a));
    if (!matches.length) return [];
    return db.runTransaction(async tx => {
      const profile = await tx.get(ref);
      if (!profile.exists || profile.get('deleting') || (profile.get('userId') !== uid && !(await privateChatDeadline(profile,tx)))) return [];
      const docs = await tx.getAll(...matches.map(r => ref.collection('preparedAnswers').doc(r.id)));
      const access = new Map<string, Awaited<ReturnType<typeof readableScope>>>();
      const rows:DocumentVector[] = [];
      for (let i=0;i<docs.length;i++) {
        const entry = docs[i].data(), hit = matches[i];
        if (!entry || entry.ownerId !== profile.get('userId') || hit.metadata?.revision !== entry.revision) continue;
        if (!access.has(entry.scopeKey)) access.set(entry.scopeKey, await readableScope(tx,profile,uid,entry.scope,offset).catch(()=>null));
        const source = access.get(entry.scopeKey);
        if (source && source.version === entry.sourceVersion) rows.push({id:hit.id,values:[],score:hit.score,metadata:{
          type:'text',userId:entry.ownerId,uploadDate:'',originalFileName:hit.id,contentType:'text/plain',
          size:entry.answer.length,description:[source.name,entry.question,entry.answer,entry.attachment?.name].filter(Boolean).join('\n')}});
      }
      return rows;
    },{readOnly:true});
  }

  async searchChatContext(query: string, userId: string, avatarId?: string, onPartial?:()=>void): Promise<[DocumentVector[], DocumentVector[]]> {
    const global = process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data';
    try {
      const [names, vector] = await Promise.all([this.indexNames(), this.generateTextEmbedding(query)]);
      const personal = this.personalMemory(names, userId, avatarId, vector, 8, onPartial);
      const shared = names.has(global) ? this.queryNamespace(global, 'global', vector, 6) : Promise.resolve([]);
      // The public supplement is optional; personal memory is required.
      if (!names.has(global)) console.warn('Memory search partial: shared index not found');
      return await Promise.all([personal, shared.catch(() => {
        console.warn('Memory search partial: shared query unavailable');
        return [];
      })]);
    } catch {
      console.warn('Chat retrieval unavailable');
      throw new HttpsError('unavailable','Memory search unavailable');
    }
  }

  async searchSimilarDocuments(query: string, userId: string, topK = 5,
    _filter?: Partial<DocumentMetadata>, avatarId?: string): Promise<DocumentVector[]> {
    try {
      const [names, vector] = await Promise.all([this.indexNames(), this.generateTextEmbedding(query)]);
      return await this.personalMemory(names, userId, avatarId, vector, topK);
    } catch {
      console.warn('Personal retrieval unavailable');
      throw new HttpsError('unavailable','Memory search unavailable');
    }
  }

  /// Löscht Dokument aus Pinecone
  async deleteDocument(documentId: string): Promise<void> {
    try {
      await this.initializeIndex();

      const index = this.pinecone.index(this.indexName);
      await index.deleteOne(documentId);

      console.log('Document deleted from Pinecone');
    } catch (error) {
      console.error('Error deleting document from Pinecone');
      throw error;
    }
  }

  // Personal imports use the UID itself as their namespace. Scope by both
  // namespace and verified metadata, never by a prefix or the default index.
  async deleteAccountImports(uid:string, recorded:string[]=[]):Promise<void> {
    if(!uid || uid==='global')throw Error('Invalid personal document owner');
    const inventory=await this.indexNames();
    const required=new Set(recorded);
    for(const name of new Set([...required,...inventory])){
      const index=this.pinecone.index(name);
      try {
        // Imports predating the destination ledger can live in another index.
        // An explicitly recorded write wins over stale provider statistics.
        if(!required.has(name)&&name!==this.indexName&&
           !Object.prototype.hasOwnProperty.call((await index.describeIndexStats()).namespaces ?? {},uid))continue;
        await index.namespace(uid).deleteMany({userId:{$eq:uid}});
      } catch(error) {
        if(!(error instanceof Errors.PineconeNotFoundError))throw error;
      }
    }
  }

  /// Löscht alle Dokumente eines Users
  async deleteUserDocuments(userId: string): Promise<void> {
    try {
      await this.initializeIndex();

      const index = this.pinecone.index(this.indexName);
      await index.deleteMany({
        userId: { $eq: userId },
      });

      console.log('User documents deleted from Pinecone');
    } catch (error) {
      console.error('Error deleting user documents from Pinecone');
      throw error;
    }
  }

  /// Generiert Kontext für KI-Avatar basierend auf Query
  async generateAvatarContext(
    query: string,
    userId: string,
    maxContextLength: number = 2000
  ): Promise<string> {
    try {
      // Ähnliche Dokumente suchen
      const similarDocs = await this.searchSimilarDocuments(query, userId, 10);

      if (similarDocs.length === 0) {
        return 'Keine relevanten Informationen gefunden.';
      }

      // Kontext aus ähnlichen Dokumenten zusammenstellen
      let context = '';
      let currentLength = 0;

      for (const doc of similarDocs) {
        const docContent = this.extractContentFromMetadata(doc.metadata);
        const docText = `[${doc.metadata.type.toUpperCase()}] ${docContent}\n\n`;

        if (currentLength + docText.length <= maxContextLength) {
          context += docText;
          currentLength += docText.length;
        } else {
          break;
        }
      }

      return context.trim();
    } catch {
      console.error('Error generating avatar context');
      return 'Fehler beim Generieren des Kontexts.';
    }
  }

  /// Extrahiert Content aus Metadaten
  private extractContentFromMetadata(metadata: DocumentMetadata): string {
    if (metadata.description) {
      return metadata.description;
    }

    // Fallback basierend auf Typ
    switch (metadata.type) {
      case 'text':
        return `Textdokument: ${metadata.originalFileName}`;
      case 'image':
        return `Bild: ${metadata.originalFileName}`;
      case 'video':
        return `Video: ${metadata.originalFileName}`;
      case 'audio':
        return `Audio: ${metadata.originalFileName}`;
      default:
        return `Dokument: ${metadata.originalFileName}`;
    }
  }

  /// Index-Statistiken abrufen
  async getIndexStats(): Promise<any> {
    try {
      await this.initializeIndex();

      const index = this.pinecone.index(this.indexName);
      const stats = await index.describeIndexStats();

      return stats;
    } catch (error) {
      console.error('Error getting index stats');
      throw error;
    }
  }
}
