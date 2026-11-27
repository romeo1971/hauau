"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RejectedAdWrite = void 0;
// A provider can explicitly reject a write before creating an object.
// Timeouts and transport errors require read-back before any further creation.
class RejectedAdWrite extends Error {
}
exports.RejectedAdWrite = RejectedAdWrite;
//# sourceMappingURL=adProvisionTypes.js.map