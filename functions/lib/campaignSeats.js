"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.seatError = exports.poolCollection = exports.poolKey = exports.candidatesOf = exports.seatsOf = exports.isRound = exports.initialSeat = exports.campaignGenres = exports.reservationDay = exports.sourceVersion = void 0;
exports.capacity = capacity;
exports.randomPreset = randomPreset;
exports.mySeat = mySeat;
exports.occupy = occupy;
exports.validatePositions = validatePositions;
exports.ownerQuote = ownerQuote;
exports.invitationMedia = invitationMedia;
exports.occupyPositions = occupyPositions;
exports.confirmedLineup = confirmedLineup;
exports.writeSeats = writeSeats;
exports.updatePoolChoice = updatePoolChoice;
const admin = __importStar(require("firebase-admin"));
const crypto_1 = require("crypto");
const https_1 = require("firebase-functions/v2/https");
const mediaPricing_1 = require("./mediaPricing");
const sourceVersion = (o) => (0, mediaPricing_1.mediaKey)([o.key, o.sellerId, o.mediaUrl, o.sourceCreatedAt.seconds.toString(), o.sourceCreatedAt.nanoseconds.toString()]);
exports.sourceVersion = sourceVersion;
exports.reservationDay = 24 * 60 * 60 * 1000;
exports.campaignGenres = ['pop', 'hiphop', 'electronic', 'rock', 'jazz', 'classical'];
const initialSeat = (uid) => ({ uid, state: 'invited', until: 0, sequence: 0, nextRound: false });
exports.initialSeat = initialSeat;
const isRound = (c) => Number.isInteger(c.get('seatLimit'));
exports.isRound = isRound;
const seatsOf = (c) => c.get('seats').map(s => ({ ...s }));
exports.seatsOf = seatsOf;
const candidatesOf = (c) => c.get('candidates');
exports.candidatesOf = candidatesOf;
const poolKey = (campaign, uid) => (0, mediaPricing_1.mediaKey)([campaign, uid]);
exports.poolKey = poolKey;
const poolCollection = () => admin.firestore().collection('campaignCandidatePool');
exports.poolCollection = poolCollection;
const seatError = (s) => new https_1.HttpsError('failed-precondition', s);
exports.seatError = seatError;
function capacity(n) {
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 4)
        throw (0, exports.seatError)('Wähle ein bis vier Plätze.');
    return n;
}
function randomPreset(genre) {
    if (!exports.campaignGenres.includes(genre))
        throw (0, exports.seatError)('Musikstil auswählen.');
    return genre + '-' + ['sleeve', 'poster', 'notes'][(0, crypto_1.randomInt)(3)];
}
function mySeat(c, uid) { return (0, exports.seatsOf)(c).find(s => s.uid === uid); }
function occupy(seats, limit, now, paid, start) {
    let free = limit - seats.filter(s => s.state === 'paid' || s.state === 'reserved').length;
    for (const s of seats.filter(s => s.state === 'waiting').sort((a, b) => a.sequence - b.sequence)) {
        if (free <= 0 || now >= start || (paid && now + exports.reservationDay > start))
            break;
        s.state = paid ? 'reserved' : 'paid';
        s.until = paid ? now + exports.reservationDay : 0;
        free--;
    }
}
function validatePositions(items, limit) {
    const used = new Set(), standby = new Set(), planned = new Set();
    for (const item of items) {
        if (!Array.isArray(item.positions) || item.positions.length > limit)
            throw (0, exports.seatError)('Platzzuordnung prüfen.');
        if (!item.positions.length) {
            if (standby.has(item.ownerId))
                throw (0, exports.seatError)('Ein Nachrückmedium je Owner auswählen.');
            standby.add(item.ownerId);
        }
        else
            planned.add(item.ownerId);
        for (const n of item.positions) {
            if (!Number.isInteger(n) || n < 1 || n > limit || used.has(n))
                throw (0, exports.seatError)('Jeder Platz benötigt genau eine gültige Zuordnung.');
            used.add(n);
        }
    }
    if ([...standby].some(uid => planned.has(uid)))
        throw (0, exports.seatError)('Owner mit fest eingeplanten Medien benötigen keinen Nachrückplatz.');
}
function ownerQuote(c, uid) {
    const files = c.get('positioned') ? (0, exports.candidatesOf)(c).filter(i => i.ownerId === uid) : [];
    const quantity = Math.max(1, files.reduce((n, i) => { var _a; return n + (((_a = i.positions) === null || _a === void 0 ? void 0 : _a.length) || 0); }, 0));
    const ownerBudget = c.get('ownerBudget') * quantity, ownerFee = c.get('ownerFee') * quantity;
    return { quantity, ownerBudget, ownerFee, net: ownerBudget + ownerFee };
}
function invitationMedia(items) {
    return items.map(i => { var _a; return i.name + (((_a = i.positions) === null || _a === void 0 ? void 0 : _a.length) ? ' · ' + i.positions.map(n => 'Platz ' + n).join(', ') : ''); });
}
// Keep numbered invitations together. Standby owners may take an unassigned position
// or a position released by a decline, expired reservation or unanswered invitation.
function occupyPositions(seats, items, limit, now, paid, start, deadline) {
    if (now >= start || (paid && now + exports.reservationDay > start))
        return;
    const free = new Set(Array.from({ length: limit }, (_, n) => n + 1));
    const proposals = (uid) => items.filter(i => i.ownerId === uid).flatMap(i => i.positions || []);
    for (const seat of seats) {
        if (seat.state === 'paid' || seat.state === 'reserved') {
            for (const n of seat.positions || [])
                free.delete(n);
        }
        else if (seat.state === 'waiting' || (seat.state === 'invited' && now < deadline)) {
            for (const n of proposals(seat.uid))
                free.delete(n);
        }
    }
    for (const seat of seats.filter(s => s.state === 'waiting').sort((a, b) => a.sequence - b.sequence)) {
        const assigned = proposals(seat.uid);
        if (!assigned.length) {
            const next = free.values().next();
            if (next.done)
                continue;
            assigned.push(next.value);
            free.delete(next.value);
        }
        seat.positions = assigned.sort((a, b) => a - b);
        seat.state = paid ? 'reserved' : 'paid';
        seat.until = paid ? now + exports.reservationDay : 0;
    }
}
function confirmedLineup(seats, items, limit) {
    const lineup = Array(limit).fill(null);
    for (const seat of seats.filter(s => s.state === 'paid')) {
        const own = items.filter(i => i.ownerId === seat.uid);
        for (const n of seat.positions || []) {
            const file = own.find(i => { var _a; return (_a = i.positions) === null || _a === void 0 ? void 0 : _a.includes(n); }) || own.find(i => { var _a; return !((_a = i.positions) === null || _a === void 0 ? void 0 : _a.length); });
            if (!file || n < 1 || n > limit || lineup[n - 1])
                throw (0, exports.seatError)('Ungültige bestätigte Platzzuordnung.');
            lineup[n - 1] = file;
        }
    }
    return lineup.filter((item) => item !== null);
}
function poolEntries(c, uid) {
    return (0, exports.candidatesOf)(c).filter(i => i.ownerId === uid).map((item, n) => ({
        item, ref: (0, exports.poolCollection)().doc(n ? (0, mediaPricing_1.mediaKey)([c.id, uid, item.version]) : (0, exports.poolKey)(c.id, uid))
    }));
}
function writePool(tx, c, seat) {
    for (const { ref, item } of poolEntries(c, seat.uid)) {
        tx.set(ref, { source: c.id, item, genre: c.get('genre'), availableGenre: c.get('genre'),
            interested: seat.nextRound, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    }
}
// One transaction owns availability, inbox updates, pool membership and the public lineup.
function writeSeats(tx, c, seats, now, close = false) {
    const limit = capacity(c.get('seatLimit')), items = (0, exports.candidatesOf)(c), was = (0, exports.seatsOf)(c);
    const positioned = c.get('positioned') === true;
    if (positioned)
        occupyPositions(seats, items, limit, now, c.get('paid'), c.get('start'), c.get('deadline'));
    else
        occupy(seats, limit, now, c.get('paid'), c.get('start'));
    const confirmed = seats.filter(s => s.state === 'paid').sort((a, b) => a.sequence - b.sequence).map(s => s.uid);
    const lineup = positioned ? confirmedLineup(seats, items, limit) : confirmed.map(uid => items.find(i => i.ownerId === uid));
    const creatorOrder = !!c.get('creatorLandingId');
    const filled = lineup.length === limit, closed = !filled && close && (creatorOrder || now >= c.get('start')) && !seats.some(s => s.state === 'reserved');
    for (const s of creatorOrder ? [] : seats) {
        if ((filled || closed) && s.state !== 'declined' && s.state !== 'paid') {
            s.state = 'pool';
            s.until = 0;
            writePool(tx, c, s);
        }
        const before = was.find(prior => prior.uid === s.uid);
        if ((before === null || before === void 0 ? void 0 : before.state) !== s.state || (before === null || before === void 0 ? void 0 : before.until) !== s.until) {
            const title = s.state === 'reserved' ? (s.positions && s.positions.length > 1 ? 'Deine ' + s.positions.length + ' Plätze sind 24 Stunden reserviert' : 'Dein Platz ist 24 Stunden reserviert') : s.state === 'pool' ? 'Kampagnenauswahl abgeschlossen' : c.get('page').title;
            tx.set(c.ref.firestore.doc('users/' + s.uid + '/campaignInvitations/' + c.id), {
                title, media: invitationMedia(items.filter(i => i.ownerId === s.uid)), state: s.state, reservedUntil: s.until, createdAt: admin.firestore.FieldValue.serverTimestamp()
            }, { merge: true });
        }
    }
    const update = { seats, confirmed,
        nextSeatAt: filled || closed ? admin.firestore.FieldValue.delete() : Math.min(c.get('start'), ...(positioned && now < c.get('deadline') ? [c.get('deadline')] : []), ...seats.filter(s => s.state === 'reserved').map(s => s.until)) };
    if (filled) {
        update.items = lineup;
        if (!creatorOrder)
            update.page = { ...c.get('page'), preset: c.get('finalPreset') };
        update.status = c.get('paid') ? 'funded' : 'published';
        update.published = true;
        if (c.get('paid') && !c.get('creativeVersions') && !c.get('meta') && !c.get('tiktok')) {
            update.adMode = 'automatic';
            update.adBooking = 'preparing';
            tx.create(c.ref.firestore.collection('campaignAdJobs').doc(c.id), { nextAttemptAt: now, attempt: 0 });
        }
    }
    else if (closed) {
        update.status = 'expired';
        update.published = false;
    }
    tx.update(c.ref, update);
}
async function updatePoolChoice(uid, c, tx, interested) {
    const entries = poolEntries(c, uid);
    const rows = entries.length ? await tx.getAll(...entries.map(e => e.ref)) : [];
    const available = rows.filter(row => row.exists && row.get('availableGenre'));
    if (!available.length)
        throw (0, exports.seatError)('Diese Vormerkung wurde bereits für eine weitere Einladung verwendet.');
    const seats = (0, exports.seatsOf)(c), s = seats.find(v => v.uid === uid);
    if (!s || s.state !== 'pool')
        throw (0, exports.seatError)('Kein verfügbarer Poolplatz.');
    s.nextRound = interested;
    if (!interested)
        s.state = 'declined';
    for (const row of available)
        tx.update(row.ref, { interested, ...(!interested && { availableGenre: admin.firestore.FieldValue.delete() }) });
    tx.update(c.ref, { seats });
    tx.set(c.ref.firestore.doc('users/' + uid + '/campaignInvitations/' + c.id), { state: s.state }, { merge: true });
    return { state: s.state };
}
//# sourceMappingURL=campaignSeats.js.map