import { setupCode } from '../server/auth';
import { config } from '../server/config';
import { openStore } from '../server/store';

const store = openStore(config.dataDir);
console.log(`${config.origin}/setup#${setupCode(store)}`);
store.close();
