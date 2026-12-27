// Preloaded by postgres-only-writes.test.js: any attempt to load SQLite fails loudly.
const Module = require('node:module');
const load = Module._load;
Module._load = function (request, ...rest) {
  if (/sqlite/i.test(request) || /(^|\/)UserDatabase(-fixed)?(\.js)?$/.test(request)) {
    console.error(`SQLITE_BLOCKED ${request}`);
    throw new Error(`SQLite must not be loaded in PostgreSQL mode: ${request}`);
  }
  return load.call(this, request, ...rest);
};
