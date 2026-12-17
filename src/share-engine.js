const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');

const sha256 = b => crypto.createHash('sha256').update(b).digest();
const pbkdf = (pin, salt) => crypto.pbkdf2Sync(Buffer.from(pin.trim()), salt, 250000, 32, 'sha256');
const hmac = (key, challenge) => crypto.createHmac('sha256', key).update(challenge).digest();
const ip4 = s => String(s || '').replace(/^::ffff:/, '');
class Reader {
  constructor(socket) { this.s=socket; this.buf=Buffer.alloc(0); this.wait=[]; this.err=null;
    socket.on('data', d=>{this.buf=Buffer.concat([this.buf,d]);this.flush();});
    socket.on('error',e=>{this.err=e;this.flush();});
    socket.on('close',()=>{this.err ||= new Error('Connection closed');this.flush();});
  }
  flush(){ while(this.wait.length && (this.buf.length>=this.wait[0].n || this.err)){const w=this.wait.shift();if(this.buf.length>=w.n){const b=this.buf.subarray(0,w.n);this.buf=this.buf.subarray(w.n);w.ok(b);}else w.bad(this.err);} }
  read(n){return new Promise((ok,bad)=>{this.wait.push({n,ok,bad});this.flush();});}
}
const write = (s,b) => new Promise((ok,bad)=>s.write(b,e=>e?bad(e):ok()));
const readInt = async (r,n) => (await r.read(n))[n===4?'readInt32BE':'readBigInt64BE'](0);
const intBuf = n => {const b=Buffer.alloc(4);b.writeInt32BE(n);return b;};
const longBuf = n => {const b=Buffer.alloc(8);b.writeBigInt64BE(BigInt(n));return b;};

class ShareEngine {
  constructor(settings, hooks={}) {
    this.settings=settings; this.hooks=hooks; this.server=null; this.history=[];
    this.active=new Set(); this.activePartials=new Set(); this.blocked=new Set(settings.BlockedIpHashes||[]);
  }
  emit(type, data={}) { this.hooks.onEvent?.({type,...data}); }
  persistSettings() { this.hooks.onSettingsChanged?.(this.settings); }
  async start(){ await this.listen(); }
  async stop(){
    // Destroy active sockets first; server.close() otherwise waits for them forever.
    for (const s of this.active) s.destroy();
    if (this.server) {
      const server = this.server;
      this.server = null;
      await new Promise(resolve => server.close(() => resolve()));
    }
  }
  async restart(){ await this.stop(); await this.listen(); }
  listen(){return new Promise((resolve,reject)=>{
    this.server=net.createServer(s=>this.incoming(s));
    this.server.once('error',reject); this.server.listen(Number(this.settings.Port)||5050,'0.0.0.0',()=>{this.server.removeListener('error',reject);resolve();});
  });}
  blockedHash(ip){return sha256(Buffer.from(ip4(ip))).toString('hex').toUpperCase();}
  isBlocked(ip){return this.blocked.has(this.blockedHash(ip));}
  getDevices(){const ips=[...new Set([...(this.settings.PeerIps||[]),...(this.settings.TrustedIps||[])])];return ips.map(ip=>({ip,name:this.settings.DeviceNames?.[ip]||ip,trusted:(this.settings.TrustedIps||[]).includes(ip),blocked:this.isBlocked(ip)}));}
  addDevice(ip,name){
    ip=ip4(ip).trim(); if(!net.isIP(ip)) throw Error('Invalid IP address');
    this.settings.PeerIps=[...new Set([...(this.settings.PeerIps||[]),ip])];
    this.settings.DeviceNames ||= {}; this.settings.DeviceNames[ip]=name||ip;
    this.persistSettings();
  }
  removeDevice(ip){
    this.settings.PeerIps=(this.settings.PeerIps||[]).filter(x=>x!==ip);
    this.settings.TrustedIps=(this.settings.TrustedIps||[]).filter(x=>x!==ip);
    this.settings.OutgoingTrustedIps=(this.settings.OutgoingTrustedIps||[]).filter(x=>x!==ip);
    if(this.settings.DeviceNames) delete this.settings.DeviceNames[ip];
    this.persistSettings();
  }
  setBlocked(ip,on){
    ip=ip4(ip).trim(); if(!net.isIP(ip)) throw Error('Invalid IP address');
    const h=this.blockedHash(ip); on?this.blocked.add(h):this.blocked.delete(h);
    this.settings.BlockedIpHashes=[...this.blocked]; this.persistSettings();
  }
  setPairingPin(pin){
    if(!/^\d{8}$/.test(pin)) throw Error('PIN must contain exactly 8 digits');
    const salt=crypto.randomBytes(16);
    this.settings.PairingSaltBase64=salt.toString('base64');
    this.settings.PairingKeyVerifier=pbkdf(pin,salt).toString('base64');
    this.persistSettings();
  }
  async authenticate(r,ip){
    const mode=(await r.read(1))[0];
    if(this.isBlocked(ip))return 2;
    if(mode===0)return (this.settings.TrustedIps||[]).includes(ip)?1:0;
    if(mode!==1)return 0;
    const salt=Buffer.from(this.settings.PairingSaltBase64||'','base64');
    if(salt.length!==16 || !this.settings.PairingKeyVerifier){await write(r.s,Buffer.from([0]));return 0;}
    await write(r.s,Buffer.from([1]));const challenge=crypto.randomBytes(32);
    await write(r.s,salt);await write(r.s,challenge);
    const proof=await r.read(32);
    return crypto.timingSafeEqual(hmac(Buffer.from(this.settings.PairingKeyVerifier,'base64'),challenge),proof)?1:0;
  }
  safeFileName(input) {
    let name = path.basename(String(input || '').replace(/\\/g, '/'))
      .replace(/[\\/:*?"<>|\x00-\x1F]/g, '_').trim();
    if (!name || name === '.' || name === '..') name = 'received-file';
    if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i.test(name)) name = '_' + name;
    return name.slice(0, 240);
  }
  record(entry) {
    this.history.push({ time: new Date().toISOString(), ...entry });
    if (this.history.length > 2000) this.history.splice(0, this.history.length - 2000);
    this.hooks.onHistory?.(this.history);
    this.emit('history', { rows: this.history.slice(-100).reverse() });
  }
  async incoming(socket){
    const max = Math.max(1, Math.min(16, Number(this.settings.MaxParallelTransfers) || 2));
    if (this.active.size >= max) { socket.end(); return; }
    this.active.add(socket); socket.setNoDelay(true);
    socket.setTimeout(Number(this.settings.SocketTimeoutSeconds || 180) * 1000, () => socket.destroy(new Error('انتهت مهلة الاتصال')));
    const ip=ip4(socket.remoteAddress);const r=new Reader(socket);
    let lockedPartial=null;
    try{
      const auth=await this.authenticate(r,ip);
      await write(socket,Buffer.from([auth]));
      if(auth!==1){this.emit('error',{message:auth===2?'الجهاز محظور':'الجهاز غير موثوق أو PIN غير صحيح',ip});return;}
      const magic=(await r.read(5)).toString('ascii');if(magic!=='IOTC8')throw Error('Unsupported protocol version');
      const nameLen=await readInt(r,4), sizeBig=await readInt(r,8);
      const maxBytes = BigInt(Math.max(1, Number(this.settings.MaxFileSizeMb) || 2048)) * 1048576n;
      if(nameLen<1||nameLen>240||sizeBig<0n||sizeBig>BigInt(Number.MAX_SAFE_INTEGER)||sizeBig>maxBytes)throw Error('Invalid transfer header');
      const size=Number(sizeBig);
      const hash=await r.read(32);const rawName=await r.read(nameLen);
      const name=this.safeFileName(rawName.toString('utf8'));
      const request={ip,name,size,device:this.settings.DeviceNames?.[ip]||ip};
      let decision;
      if (this.settings.AutoAcceptTrusted && (this.settings.TrustedIps||[]).includes(ip)) {
        decision = 1;
      } else {
        const timeoutMs = Math.max(5, Math.min(600, Number(this.settings.RequestTimeoutSeconds) || 120)) * 1000;
        let timer;
        try {
          decision = await Promise.race([
            Promise.resolve(this.hooks.onIncoming?.(request)),
            new Promise(resolve => { timer = setTimeout(() => resolve(0), timeoutMs); })
          ]);
        } finally { clearTimeout(timer); }
      }
      if (![1,2].includes(decision)) decision = 0;
      if(decision===2){
        this.settings.PeerIps=[...new Set([...(this.settings.PeerIps||[]),ip])];
        this.settings.TrustedIps=[...new Set([...(this.settings.TrustedIps||[]),ip])];
        this.settings.OutgoingTrustedIps=[...new Set([...(this.settings.OutgoingTrustedIps||[]),ip])];
        this.settings.DeviceNames ||= {}; this.settings.DeviceNames[ip]=request.device;
        this.persistSettings();
      }
      await write(socket,Buffer.from([decision===2?2:decision===1?1:0]));
      if(!decision)return;
      const destRoot=this.settings.DeviceReceiveFolders?.[ip]||this.settings.ReceiveFolder||path.join(os.homedir(),'Desktop');
      fs.mkdirSync(destRoot,{recursive:true});const dest=path.join(destRoot,name);
      const partial=dest+'.'+hash.subarray(0,8).toString('hex')+'.partial';
      // Prevent two simultaneous transfers from writing to the same resume file.
      if (this.activePartials.has(partial)) throw Error('يوجد نقل آخر لنفس الملف قيد التنفيذ');
      this.activePartials.add(partial); lockedPartial=partial;
      let offset=0;
      try {
        const st=fs.lstatSync(partial);
        if (!st.isFile() || st.isSymbolicLink()) throw Error('Invalid partial file');
        offset=st.size;
      } catch (e) { if (e.code !== 'ENOENT') throw e; }
      if(offset>size){fs.unlinkSync(partial);offset=0;}
      await write(socket,longBuf(offset));
      const out=fs.createWriteStream(partial,{flags:offset?'a':'w'});
      let streamError=null;
      out.on('error', e => { streamError=e; });
      let remaining=size-offset;
      while(remaining>0){
        if(streamError) throw streamError;
        const chunk=await r.read(Math.min(1024*1024,remaining));
        await new Promise((ok,bad)=>out.write(chunk,e=>e?bad(e):ok()));
        remaining-=chunk.length;
        this.emit('progress',{direction:'download',name,done:size-remaining,total:size,ip});
      }
      await new Promise((ok,bad)=>out.end(e=>e?bad(e):ok()));
      if(streamError) throw streamError;
      const actual=await new Promise((resolve,reject)=>{const h=crypto.createHash('sha256');const rs=fs.createReadStream(partial);rs.on('data',c=>h.update(c));rs.on('error',reject);rs.on('end',()=>resolve(h.digest()));});
      if(!crypto.timingSafeEqual(actual,hash)){await write(socket,Buffer.from([0]));throw Error('SHA-256 mismatch');}
      let final=dest;for(let n=1;fs.existsSync(final);n++)final=path.join(destRoot,`${path.parse(name).name} (${n})${path.extname(name)}`);
      fs.renameSync(partial,final);await write(socket,Buffer.from([1]));
      this.record({direction:'Incoming',name,size,ip,status:'Success'});
      this.emit('complete',{direction:'download',name,size,ip,path:final});this.hooks.onNotify?.('تم استلام الملف',name);
    }catch(e){
      this.record({direction:'Incoming',ip,status:'Failed',error:e.message});
      this.emit('error',{message:e.message,ip});
    }
    finally{
      if (lockedPartial) this.activePartials.delete(lockedPartial);
      this.active.delete(socket); socket.end(); socket.destroy();
    }
  }
  async sendOne(file,ip,pin=''){
    ip=ip4(ip).trim();
    if (!net.isIP(ip)) throw Error('عنوان IP غير صالح');
    const stat=fs.statSync(file);if(!stat.isFile())throw Error('Only regular files can be sent');const name=Buffer.from(path.basename(file),'utf8');if(name.length>240)throw Error('Filename too long');
    if(stat.size > (Number(this.settings.MaxFileSizeMb)||2048)*1048576) throw Error('File exceeds configured size limit');
    const socket=net.createConnection({host:ip,port:Number(this.settings.Port)||5050});this.active.add(socket);
    try{
      await new Promise((ok,bad)=>{
        socket.once('connect',ok);
        socket.once('error',bad);
        socket.setTimeout(Number(this.settings.SocketTimeoutSeconds || 180) * 1000,
          () => socket.destroy(new Error('انتهت مهلة الاتصال')));
      });
      socket.setNoDelay(true);
      const r=new Reader(socket);
      await write(socket,Buffer.from([pin?1:0]));
      if(pin){const ready=(await r.read(1))[0];if(ready!==1)throw Error(ready===2?'Blocked by receiver':'Pairing disabled');const salt=await r.read(16),challenge=await r.read(32);await write(socket,hmac(pbkdf(pin,salt),challenge));}
      const auth=(await r.read(1))[0];if(auth!==1)throw Error(auth===2?'Blocked by receiver':'Authentication failed');
      const dataHash=crypto.createHash('sha256');const fd=fs.createReadStream(file);for await(const c of fd)dataHash.update(c);const hash=dataHash.digest();
      await write(socket,Buffer.from('IOTC8'));await write(socket,intBuf(name.length));await write(socket,longBuf(stat.size));await write(socket,hash);await write(socket,name);
      const approval=(await r.read(1))[0];if(approval!==1&&approval!==2)throw Error('Receiver rejected transfer');
      const offset=Number(await readInt(r,8));if(offset<0||offset>stat.size)throw Error('Invalid resume offset');
      const stream=fs.createReadStream(file,{start:offset});let sent=offset;
      for await(const chunk of stream){await write(socket,chunk);sent+=chunk.length;this.emit('progress',{direction:'upload',name:name.toString(),done:sent,total:stat.size,ip});}
      const ack=(await r.read(1))[0];if(ack!==1)throw Error('Receiver failed integrity verification');
      this.record({direction:'Outgoing',name:name.toString(),size:stat.size,ip,status:'Success'});
      this.emit('complete',{direction:'upload',name:name.toString(),size:stat.size,ip});return true;
    }finally{this.active.delete(socket);socket.end();socket.destroy();}
  }
  async sendFiles(paths,ips,pin=''){
    if (!Array.isArray(paths) || !Array.isArray(ips) || !paths.length || !ips.length)
      throw Error('اختر ملفاً وجهازاً مستقبلاً على الأقل');
    if (paths.length > 500) throw Error('الحد الأقصى 500 ملف في العملية الواحدة');
    if (ips.length > 100) throw Error('الحد الأقصى 100 جهاز في العملية الواحدة');
    const results=[];
    for(const ip of ips){for(const file of paths){
      try { await this.sendOne(file,ip,pin); results.push({ip,file,ok:true}); }
      catch(e) {
        results.push({ip,file,ok:false,error:e.message});
        this.record({direction:'Outgoing',name:path.basename(String(file)),ip,status:'Failed',error:e.message});
        this.emit('error',{message:e.message,ip,file});
      }
    }}
    return results;
  }
}
module.exports={ShareEngine};
