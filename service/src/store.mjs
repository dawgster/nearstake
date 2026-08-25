// Single-file JSON state with atomic writes. At NearStake's scale (a few
// hundred pools, one nonce per publish attempt) this is plenty, and it keeps
// the service deployable on a plain volume with no database process.
import fs from 'node:fs';
import path from 'node:path';

export class JsonStore {
  #filePath;
  #data;

  constructor(filePath, initial = {}) {
    this.#filePath = filePath;
    this.#data = initial;
    try {
      this.#data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  get(key) {
    return this.#data[key];
  }

  set(key, value) {
    this.#data[key] = value;
    this.flush();
    return value;
  }

  /** Applies many mutations with a single flush at the end. */
  update(mutator) {
    mutator(this.#data);
    this.flush();
  }

  delete(key) {
    delete this.#data[key];
    this.flush();
  }

  entries() {
    return Object.entries(this.#data);
  }

  flush() {
    fs.mkdirSync(path.dirname(this.#filePath), { recursive: true });
    const temporary = `${this.#filePath}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(this.#data));
    fs.renameSync(temporary, this.#filePath);
  }
}
