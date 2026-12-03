const Module=require('module'),fs=require('fs'),os=require('os'),path=require('path');
const orig=Module._load;
Module._load=function(r,...a){if(r==='electron')return{safeStorage:{isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async s=>Buffer.from('ENC:'+Buffer.from(s).toString('hex')),decryptStringAsync:async b=>({shouldReEncrypt:false,result:Buffer.from(b.toString().slice(4),'hex').toString()})}};return orig.call(this,r,...a)};
const A=require('../src/asistente.js');
A._fetch(async()=>({ok:true,status:200,json:async()=>({})}));
const kf=path.join(os.tmpdir(),'ia-k-'+Date.now()+'.json');let ok=0,ko=0;const t=(n,c)=>{c?ok++:(ko++,console.log('FALLA',n))};
(async()=>{A.init({keyFile:kf});
 if(process.platform==='darwin'){   // macOS no usa el llavero desde la 1.0.30 (src/llavero.js): la clave solo vive en memoria
  let r=await A.guardarClave('Z'.repeat(30));t('macOS: solo en memoria',r.ok&&r.persistente===false&&!fs.existsSync(kf));
  let e=await A.estado();t('macOS: no se presenta como cifrada',e.gemini.clave===true&&e.gemini.cifrada===false);
  A.quitarClave();e=await A.estado();t('macOS: quitada',e.gemini.clave===false);
  console.log('ok',ok,'ko',ko);process.exit(0)}
 let r=await A.guardarClave('Z'.repeat(30));t('persistente',r.ok&&r.persistente===true);
 const raw=fs.readFileSync(kf,'utf8');t('no en claro',!raw.includes('ZZZZ')&&(process.platform==='win32'||(fs.statSync(kf).mode&0o777)===0o600));
 A.init({keyFile:kf});let e=await A.estado();t('sobrevive al reinicio',e.gemini.clave===true&&e.gemini.cifrada===true);
 A.quitarClave();A.init({keyFile:kf});e=await A.estado();t('quitada del disco',e.gemini.clave===false&&!fs.existsSync(kf));
 console.log('ok',ok,'ko',ko);process.exit(0)})();
