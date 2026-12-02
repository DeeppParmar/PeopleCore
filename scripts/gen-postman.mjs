#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const permsModule = await import(pathToFileURL(path.join(rootDir, 'api', 'dist', 'security', 'permissions.js')).href);
const { ROUTE_REGISTRY } = permsModule;

const collection = {
  info: {
    name: 'PeopleCore HRMS API v1',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    description: 'Generated automatically from PeopleCore route registry.',
  },
  variable: [
    { key: 'baseUrl', value: 'http://localhost:4000' },
    { key: 'token', value: '' },
  ],
  item: ROUTE_REGISTRY.map((r) => ({
    name: `${r.id} (${r.method} ${r.path})`,
    request: {
      method: r.method,
      header: r.permission
        ? [{ key: 'Authorization', value: 'Bearer {{token}}', type: 'text' }]
        : [{ key: 'Content-Type', value: 'application/json', type: 'text' }],
      url: {
        raw: `{{baseUrl}}${r.path}`,
        host: ['{{baseUrl}}'],
        path: r.path.replace(/^\//, '').split('/'),
      },
      description: r.description,
    },
  })),
};

const outPath = path.join(rootDir, 'docs', 'postman_collection.json');
fs.writeFileSync(outPath, JSON.stringify(collection, null, 2) + '\n', 'utf8');
console.log(`Generated ${outPath} with ${collection.item.length} requests.`);
