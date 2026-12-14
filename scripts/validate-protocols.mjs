import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { readFile, readdir } from 'node:fs/promises';
const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
let count = 0;
for (const name of await readdir('protocols')) {
  if (!name.endsWith('.schema.json')) continue;
  const id = name.replace('.schema.json', '');
  const schema = JSON.parse(await readFile(`protocols/${name}`, 'utf8'));
  const example = JSON.parse(await readFile(`examples/${id}.json`, 'utf8'));
  const validate = ajv.compile(schema);
  if (!validate(example)) throw new Error(`${id}: ${ajv.errorsText(validate.errors)}`);
  const invalid = structuredClone(example);
  invalid.version = '999.0';
  if (validate(invalid)) throw new Error(`${id}: validator accepted an unsupported protocol version`);
  console.log(`✓ ${id} example validates and an unsupported version is rejected`); count++;
}
if (count !== 4) throw new Error(`Expected four protocol examples, found ${count}`);
