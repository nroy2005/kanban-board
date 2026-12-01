import { fileURLToPath } from 'node:url';
import { connect } from './db/connect';

// pnpm --filter server db:seed: migrate, then seed only if the table is empty. The server does the same on boot.
const { client } = await connect(fileURLToPath(new URL('../drizzle', import.meta.url)));
await client.end();
