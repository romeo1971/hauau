// Store every draft placement. Send each distinct file once with all its active positions.
export const mediaKey = item => JSON.stringify([item.avatarId, item.mediaType, item.documentId]);
const maxSeats = 4;

export class DraftSelection {
  items = [];

  get owners() {
    const invited = new Map();
    for (const item of this.items) {
      if (!invited.has(item.ownerId)) invited.set(item.ownerId, item);
    }
    return invited;
  }

  seats(count) {
    const seats = Array(count).fill(null);
    for (const item of this.items) {
      if (item.draftSeat && item.draftSeat <= count) seats[item.draftSeat - 1] = item;
    }
    return seats;
  }

  restore(items, count) {
    this.items = [];
    const owners = new Set(), used = new Set();
    for (const item of items || []) {
      if (!item?.ownerId || (!owners.has(item.ownerId) && owners.size >= 10)) continue;
      let seat = item.draftSeat;
      if (seat === undefined) {
        // Legacy drafts contained just the ordered, owner-unique invitation list.
        if (owners.has(item.ownerId)) continue;
        seat = this.seats(count).indexOf(null) + 1;
      }
      if (!Number.isInteger(seat) || seat < 1 || seat > maxSeats || used.has(seat)) seat = null;
      if (!seat && owners.has(item.ownerId)) continue;
      if (seat) used.add(seat);
      owners.add(item.ownerId);
      this.items.push({...item, draftSeat: seat});
    }
  }

  invitations(count) {
    const groups = new Map();
    for (const item of this.items) {
      if (item.draftSeat > count) continue;
      if (!groups.has(item.ownerId)) groups.set(item.ownerId, new Map());
      const files = groups.get(item.ownerId), key = mediaKey(item);
      if (!files.has(key)) files.set(key, {...item, positions: []});
      const file = files.get(key);
      if (item.poolId) file.poolId = item.poolId;
      if (item.requestId) file.requestId = item.requestId;
      if (item.draftSeat) file.positions.push(item.draftSeat);
    }
    for (const files of groups.values()) {
      for (const item of files.values()) item.positions.sort((a, b) => a - b);
    }
    return groups;
  }

  grow(previous, count) {
    const waiting = this.items.filter(item => !item.draftSeat);
    const seats = this.seats(count);
    for (let index = previous; index < count && waiting.length; index++) {
      if (!seats[index]) waiting.shift().draftSeat = index + 1;
    }
  }

  clearSeat(seat) {
    this.items = this.items.filter(item => item.draftSeat !== seat);
  }

  removeOwner(ownerId) {
    this.items = this.items.filter(item => item.ownerId !== ownerId);
  }

  moveSeat(from, to) {
    const source = this.items.find(item => item.draftSeat === from);
    if (!source || from === to) return;
    const target = this.items.find(item => item.draftSeat === to);
    if (target) target.draftSeat = from;
    source.draftSeat = to;
  }

  assign(item, count, {seat, replaceOwner = false} = {}) {
    if (seat != null && (!Number.isInteger(seat) || seat < 1 || seat > count)) return 'invalidSeat';
    const invited = this.owners;
    const ownerItems = this.items.filter(entry => entry.ownerId === item.ownerId);
    const same = ownerItems.find(entry => mediaKey(entry) === mediaKey(item));

    const visible = this.seats(count);
    const firstFree = visible.indexOf(null) + 1;
    const existingSeat = same?.draftSeat && same.draftSeat <= count ? same.draftSeat : null;
    const destination = seat ?? (existingSeat || firstFree || same?.draftSeat || null);
    const waiting = ownerItems.find(entry => !entry.draftSeat);
    if (!destination && ownerItems.length && (!waiting || (!same && !replaceOwner))) return 'pickOccupiedSeat';

    const displaced = destination ? this.items.find(entry => entry.draftSeat === destination) : null;
    if (!invited.has(item.ownerId) && invited.size >= 10) {
      const freesInvitation = displaced && !this.items.some(entry => entry !== displaced && entry.ownerId === displaced.ownerId);
      if (!freesInvitation) return 'inviteFull';
    }
    const replacement = {...same, ...item, draftSeat: destination};
    const previous = displaced || waiting;
    if (previous) this.items[this.items.indexOf(previous)] = replacement;
    else this.items.push(replacement);
    if (displaced && waiting) this.items.splice(this.items.indexOf(waiting), 1);
  }
}
