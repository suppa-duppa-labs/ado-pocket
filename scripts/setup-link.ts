import { openAccess } from '../server/access';
import { setupCode } from '../server/auth';
import { config } from '../server/config';

const access = openAccess(config.dataDir);
console.log(`${config.origin}/setup#${setupCode(access)}`);
access.close();
