'use strict';
const fs = require('fs');
const path = require('path');

const htmlPath = path.join(__dirname, '..', 'app.html');
if (!fs.existsSync(htmlPath)) {
  throw new Error('Mini App page is missing: ' + htmlPath);
}
const serverPath = path.join(__dirname, '..', 'server.js');
const server = fs.readFileSync(serverPath, 'utf8');
if (server.includes(String.raw`split(/\\s+/)`)) {
  throw new Error('Store admin command contains an incorrectly escaped whitespace pattern.');
}
if (server.includes(String.raw`join('\\\\n')`)) {
  throw new Error('Store checkout details contain an incorrectly escaped newline.');
}
if (!server.includes("path.join(__dirname, 'app.html')")) {
  throw new Error('Mini App route does not point to the tracked app.html file.');
}
const html = fs.readFileSync(htmlPath, 'utf8');
const inlineScripts = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
  .map(match => match[1])
  .filter(source => source.trim().length > 0);
if (inlineScripts.length === 0) {
  throw new Error('No inline Mini App script found.');
}
inlineScripts.forEach((source, index) => {
  try {
    new Function(source);
  } catch (error) {
    throw new Error('Mini App JavaScript block ' + (index + 1) + ' has a syntax error: ' + error.message);
  }
});
console.log('AURIX checks passed: server.js and ' + inlineScripts.length + ' Mini App script block(s).');
