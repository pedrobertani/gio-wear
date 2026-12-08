import fs from 'node:fs';
const files=['essencial.jpg','flora.jpg','vestido.jpg'];
const images=Object.fromEntries(files.map(f=>[f,fs.readFileSync('dist/'+f,'base64')]));
fs.mkdirSync('dist/server',{recursive:true});fs.mkdirSync('dist/.openai',{recursive:true});
fs.copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');
fs.writeFileSync('dist/server/index.js',fs.readFileSync('server.mjs','utf8')+'\nconst HTML='+JSON.stringify(fs.readFileSync('dist/index.html','utf8'))+';\nconst IMAGES='+JSON.stringify(images)+';');
