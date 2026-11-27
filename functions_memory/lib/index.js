"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const app = (0, express_1.default)();
app.use(express_1.default.json());
// CORS
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
    }
    next();
});
// MINIMAL TEST - nur Echo
app.post('/', async (req, res) => {
    console.log('Memory usage:', process.memoryUsage());
    res.status(200).json({
        message: 'Memory API V3 - MINIMAL TEST',
        received: req.body,
        memory: process.memoryUsage(),
    });
});
const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
    console.log(`Memory API listening on port ${PORT}`);
    console.log('Initial memory:', process.memoryUsage());
});
//# sourceMappingURL=index.js.map