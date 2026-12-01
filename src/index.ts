import app from './app';
import { config } from './config';
import { pool } from './db';

app.listen(config.PORT, '0.0.0.0', () => {
    console.log(`PadelTuc API escuchando en http://0.0.0.0:${config.PORT}`);
});

process.on('SIGTERM', () => {
    pool.end().then(() => process.exit(0));
});
