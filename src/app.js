import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { healthCheck } from './controllers/HealthController.js';
import v1Routes from './routes/v1.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.resolve(__dirname, '..', 'public')));

app.get('/health', healthCheck);
app.use('/v1', v1Routes);

export default app;
