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
function writePool(tx, c, seat, item) {
    tx.set((0, exports.poolCollection)().doc((0, exports.poolKey)(c.id, seat.uid)), { source: c.id, item, genre: c.get('genre'), availableGenre: c.get('genre'),
        interested: seat.nextRound, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
}
// One transaction owns availability, inbox updates, pool membership and the public lineup.
function writeSeats(tx, c, seats, now, close = false) {
    const limit = capacity(c.get('seatLimit')), items = (0, exports.candidatesOf)(c), was = (0, exports.seatsOf)(c);
    occupy(seats, limit, now, c.get('paid'), c.get('start'));
    const confirmed = seats.filter(s => s.state === 'paid').sort((a, b) => a.sequence - b.sequence).map(s => s.uid);
    const filled = confirmed.length === limit, closed = !filled && close && now >= c.get('start') && !seats.some(s => s.state === 'reserved');
    for (const s of seats) {
        const item = items.find(i => i.ownerId === s.uid);
        if ((filled || closed) && s.state !== 'declined' && s.state !== 'paid') {
            s.state = 'pool';
            s.until = 0;
            writePool(tx, c, s, item);
        }
        const before = was.find(prior => prior.uid === s.uid);
        if ((before === null || before === void 0 ? void 0 : before.state) !== s.state || (before === null || before === void 0 ? void 0 : before.until) !== s.until) {
            const title = s.state === 'reserved' ? 'Dein Platz ist 24 Stunden reserviert' : s.state === 'pool' ? 'Kampagnenauswahl abgeschlossen' : c.get('page').title;
            tx.set(c.ref.firestore.doc('users/' + s.uid + '/campaignInvitations/' + c.id), {
                title, media: [item.name], state: s.state, reservedUntil: s.until, createdAt: admin.firestore.FieldValue.serverTimestamp()
            }, { merge: true });
        }
    }
    const update = { seats, confirmed,
        nextSeatAt: filled || closed ? admin.firestore.FieldValue.delete() : Math.min(c.get('start'), ...seats.filter(s => s.state === 'reserved').map(s => s.until)) };
    if (filled) {
        update.items = confirmed.map(uid => items.find(i => i.ownerId === uid));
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
    const ref = (0, exports.poolCollection)().doc((0, exports.poolKey)(c.id, uid)), row = await tx.get(ref);
    if (!row.exists || !row.get('availableGenre'))
        throw (0, exports.seatError)('Diese Vormerkung wurde bereits für eine weitere Einladung verwendet.');
    const seats = (0, exports.seatsOf)(c), s = seats.find(v => v.uid === uid);
    if (!s || s.state !== 'pool')
        throw (0, exports.seatError)('Kein verfügbarer Poolplatz.');
    s.nextRound = interested;
    if (!interested)
        s.state = 'declined';
    tx.update(ref, { interested, ...(!interested && { availableGenre: admin.firestore.FieldValue.delete() }) });
    tx.update(c.ref, { seats });
    tx.set(c.ref.firestore.doc('users/' + uid + '/campaignInvitations/' + c.id), { state: s.state }, { merge: true });
    return { state: s.state };
}
//# sourceMappingURL=campaignSeats.js.map