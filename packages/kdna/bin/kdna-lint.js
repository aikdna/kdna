#!/usr/bin/env node
'use strict';

const args = process.argv.slice(2);
const helpMessage = [
  'kdna-lint (deprecated compatibility shim)',
  '',
  'The legacy directory-level 0.1.0 source-folder linter has been retired.',
  'Use the current CLI linter for Container 0.6.0 .kdna files and kdna.draft/1 drafts:',
  '',
  '  npx -y @aikdna/kdna-cli lint <file.kdna|draft.json>',
  '  npx -y @aikdna/kdna-cli validate <file.kdna>',
  '',
  'See docs/authoring-guide.md and specs/authoring-quality-contract.md.',
].join('\n');

if (args.includes('--help') || args.includes('-h')) {
  console.log(helpMessage);
  process.exit(0);
}

console.error(helpMessage);
process.exit(2);
