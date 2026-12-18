'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const htmlPath = path.join(root, 'app.html');
const serverPath = path.join(root, 'server.js');
if (!fs.existsSync(htmlPath)) throw new Error('Mini App page is missing: ' + htmlPath);
if (!fs.existsSync(serverPath)) throw new Error('Server file is missing: ' + serverPath);

const server = fs.readFileSync(serverPath, 'utf8');
if (!server.includes("path.join(__dirname, 'app.html')")) {
  throw new Error('Mini App route does not point to the tracked app.html file.');
}
const priceCommand = server.match(/bot\.command\('setstoreprice'[\s\S]*?\.split\(\/([^/]+)\/\)/);
if (!priceCommand || priceCommand[1] !== '\\s+') {
  throw new Error('Store price command has an invalid whitespace pattern.');
}
const orderJoin = server.match(/\.filter\(Boolean\)\.join\('([^']+)'\)/);
if (!orderJoin || orderJoin[1] !== '\\n') {
  throw new Error('Store order details must use real newline separators.');
}

const html = fs.readFileSync(htmlPath, 'utf8');
const inlineScripts = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
  .map(match => match[1])
  .filter(source => source.trim().length > 0);
if (inlineScripts.length === 0) throw new Error('No inline Mini App script found.');
inlineScripts.forEach((source, index) => {
  try {
    new Function(source);
  } catch (error) {
    throw new Error('Mini App JavaScript block ' + (index + 1) + ' has a syntax error: ' + error.message);
  }
});
console.log('AURIX checks passed: server.js, catalog/order routes and ' + inlineScripts.length + ' Mini App script block(s).');
