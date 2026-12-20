import { writeFileSync } from 'fs';
import { openApiSpec } from '../src/docs/openapi';

/** Writes docs/openapi.json, which Postman can import directly (Import → File). */
writeFileSync('docs/openapi.json', JSON.stringify(openApiSpec, null, 2));
console.log('Wrote docs/openapi.json');
