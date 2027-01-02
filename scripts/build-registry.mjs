// Publish only game metadata. This reads no KV entries or store prices.
import { mkdir, writeFile } from 'node:fs/promises';
import worker from '../worker/worker.mjs';

const response=await worker.fetch(new Request('https://build.invalid/edge-api/registry'),{}, {});
if(!response.ok)throw Error('Could not build catalogue');
const data=await response.json();
if(!/^r[0-9.]+$/.test(data.build)||!data.catalog?.length||
   data.catalog.some(g=>!g.id||!g.slug||'price' in g||'verifiedAt' in g))throw Error('Invalid public catalogue');
const folder=new URL('../public/'+data.build+'/',import.meta.url);
await mkdir(folder,{recursive:true});
await writeFile(new URL('catalog.json',folder),JSON.stringify(data));
console.log('Published metadata for',data.catalog.length,'games');
