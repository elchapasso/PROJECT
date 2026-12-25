#!/usr/bin/env node
// Contrôle fundamentals-feed.json (voir FONDAMENTAUX.md). Usage : node scripts/check-fundamentals.mjs <fichier>
import {readFileSync} from 'node:fs';
import {checkFundamentals} from '../docs/terminal/fundamentals-model.mjs';
const feed=JSON.parse(readFileSync(process.argv[2]??'docs/terminal/fundamentals-feed.json','utf8'));
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Casablanca'}).format(new Date());
const errors=checkFundamentals(feed,{today});
if(errors.length){console.error(errors.map(e=>'Erreur · '+e).join('\n'));process.exit(1);}
for(const block of ['mpob','india','nopa','china','eia','worldBank'])console.log(block.padEnd(10),feed[block]?.at(-1)?.month??'—');
console.log('fob       ',(feed.fob??[]).map(q=>q.route+' '+q.date).join(' · '));
