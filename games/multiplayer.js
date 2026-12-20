'use strict';
/* ============================================================
   РУБЕЖ — co-op multiplayer layer (PeerJS / WebRTC)
   Host-authoritative: host simulates everything, client sends
   inputs and renders snapshots. Invite link carries peer id +
   world seed, so both browsers build the identical static world.
   ============================================================ */
window.MP = (function(){
  const M = {
    hostActive:false, clientActive:false,
    peer:null, conn:null, P2:null,
    hostId:null, link:null,
    lastSnap:-99, wasPau:false, lastPhase:'day',
    snapAcc:0, inpAcc:0, eid:100000,
    hostAvatar:null, mfol:[], cFireCd:0, entered:false
  };
  const send = (o)=>{ if(M.conn && M.conn.open){ try{ M.conn.send(o); }catch(e){} } };
  const V3 = (x,y,z)=>new THREE.Vector3(x,y,z);

  // ---------- avatar ----------
  function nameSprite(text,color){
    const cv=document.createElement('canvas'); cv.width=256; cv.height=64;
    const cx=cv.getContext('2d');
    cx.fillStyle='rgba(8,12,10,.75)'; cx.fillRect(28,10,200,44);
    cx.strokeStyle=color; cx.lineWidth=3; cx.strokeRect(28,10,200,44);
    cx.fillStyle=color; cx.font='bold 28px Consolas,monospace';
    cx.textAlign='center'; cx.textBaseline='middle'; cx.fillText(text,128,33);
    const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(cv),transparent:true,depthTest:false}));
    sp.scale.set(2.2,0.55,1); sp.position.y=2.35;
    return sp;
  }
  function makeAvatar(color,name){
    const g=new THREE.Group();
    const jm=new THREE.MeshLambertMaterial({color});
    const body=box(0.55,0.75,0.35,jm); body.position.y=1.05;
    const head=new THREE.Mesh(new THREE.SphereGeometry(0.2,8,8),lam(0xd8b89a)); head.position.y=1.62;
    const l1=box(0.18,0.65,0.18,lam(0x2e2a26)); l1.position.set(-0.14,0.33,0);
    const l2=l1.clone(); l2.position.x=0.14;
    const gunM=box(0.08,0.1,0.7,lam(0x222)); gunM.position.set(0.28,1.15,-0.3);
    g.add(body,head,l1,l2,gunM,nameSprite(name,'#'+color.toString(16).padStart(6,'0')));
    g.traverse(o=>{ if(o.isMesh) o.castShadow=true; });
    scene.add(g);
    return g;
  }

  // ---------- shared FX hooks (called from game code on host) ----------
  M.fxTracer=(f,t,c)=>send({k:'tr',f:[f.x,f.y,f.z],t:[t.x,t.y,t.z],c});
  M.fxSfx=(n)=>send({k:'s',n});
  M.fxToast=(msg,cls)=>send({k:'to',msg,cls:cls||''});
  M.fxBanner=(main,sub)=>send({k:'ba',main,sub:sub||''});
  M.fxParticles=(x,y,z,n,color)=>send({k:'p',x,y,z,n,c:color});
  M.broadcastDawn=(win,rows)=>send({k:'dawn',win:win?1:0,rows,
    title:'РАССВЕТ · НОЧЬ '+S.day+' ПЕРЕЖИТА',
    sub:(S.night.stolen>0?'Зона прорвалась и утащила часть склада. Но Рубеж стоит.':'Стены выдержали. Зона отступила в туман.'),
    day:S.day});

  // ---------- targeting (host) ----------
  M.allTargets=()=>{
    const a=[{pos:playerRoot.position,dead:S.dead,hurt:hurtPlayer}];
    if(M.P2) a.push({pos:M.P2.pos,dead:M.P2.dead,hurt:p2Hurt});
    return a;
  };
  M.nearestTarget=(ep)=>{
    let best=null,bd=Infinity;
    for(const t of M.allTargets()){
      if(t.dead) continue;
      const d=dist2(ep.x,ep.z,t.pos.x,t.pos.z);
      if(d<bd){bd=d;best=t;}
    }
    return best||{pos:stashPos,dead:true,hurt:()=>{}};
  };

  // ---------- partner (player 2) on host ----------
  function addP2(){
    if(M.P2) return;
    M.P2={
      pos:V3(0,0,12), yaw:Math.PI, pitch:0, vy:0, onGround:true,
      hp:CFG.player.hp, ammo:CFG.player.mag, reserve:CFG.player.reserve,
      reloading:0, fireCd:0, carried:{scrap:0,artifacts:0,items:[]},
      followers:[], wasInside:true, dead:false, respawnT:0, waitRespawn:false,
      lastHurt:-99, inp:{k:0,y:Math.PI,p:0,f:0},
      avatar:makeAvatar(0x3a6a9a,'НАПАРНИК')
    };
    // Партнёр подключился — снимаем паузу хоста, даже если он ждал в меню с ссылкой.
    if(S.paused){ S.paused=false; S.firing=false; hideScreens(); }
    toast('Напарник подключился к Рубежу!','good');
    coopLine('КООП: напарник в игре');
    coopStatus('Напарник в игре. Общий лагерь, склад и оборона.');
  }
  function removeP2(){
    if(!M.P2) return;
    M.P2.followers.forEach(f=>scene.remove(f.g));
    scene.remove(M.P2.avatar);
    M.P2=null;
    toast('Напарник отключился','bad');
    coopLine('КООП: ждём напарника (ссылка в паузе)');
    coopStatus('Ждём подключения…');
  }
  function p2Hurt(dmg){
    const P=M.P2; if(!P||P.dead) return;
    P.hp-=dmg; P.lastHurt=S.time;
    if(!P.lastHurtFx||S.time-P.lastHurtFx>0.25){ P.lastHurtFx=S.time; send({k:'hurt'}); }
    if(P.hp<=0){ P.hp=0; p2Die(); }
  }
  function p2Die(){
    const P=M.P2; S.stats.deaths++;
    if(S.phase==='night'){
      P.dead=true; P.respawnT=3;
      toast('Напарник выбыл из строя (3с)','bad');
      return;
    }
    const items=[...P.carried.items].sort((a,b)=>b.v-a.v);
    const kept=items.slice(0,2), lost=items.slice(2);
    let keptS=0,keptA=0,lostS=0,lostA=0;
    kept.forEach(i=>{ if(i.k==='s'){S.stash.scrap+=i.v;keptS+=i.v;} else {S.stash.artifacts++;keptA++;} });
    lost.forEach(i=>{ if(i.k==='s')lostS+=i.v; else lostA++; });
    const fol=P.followers.length;
    P.followers.forEach(f=>scene.remove(f.g)); P.followers.length=0;
    P.carried={scrap:0,artifacts:0,items:[]};
    P.dead=true; P.waitRespawn=true;
    recomputeNoise();
    send({k:'death',rows:
      statRow('Потеряно лома',lostS,'bad')+statRow('Потеряно артефактов',lostA,'bad')+
      (fol?statRow('Спутники рассеялись в тумане',fol,'bad'):'')+
      statRow('Страховой карман: лом',keptS,'good')+statRow('Страховой карман: артефакты',keptA,'good')});
  }
  function p2Respawn(hp){
    const P=M.P2; if(!P) return;
    P.pos.set(0,0,-3); P.hp=hp; P.dead=false; P.waitRespawn=false; P.vy=0;
    P.ammo=CFG.player.mag; P.reloading=0;
  }
  function p2Shoot(){
    const P=M.P2;
    P.ammo--; P.fireCd=CFG.player.fireCd;
    const origin=P.pos.clone(); origin.y+=CFG.player.eye;
    const dir=V3(-Math.sin(P.yaw)*Math.cos(P.pitch), Math.sin(P.pitch), -Math.cos(P.yaw)*Math.cos(P.pitch));
    raycaster.set(origin,dir);
    const targets=[...enemyRoot.children, ...shootableWalls.filter(m=>m.visible), stashMesh];
    const hits=raycaster.intersectObjects(targets,true);
    let end=origin.clone().add(dir.clone().multiplyScalar(CFG.player.range));
    if(hits.length){
      const h=hits[0]; end=h.point;
      let o=h.object, en=null;
      while(o){ if(o.userData&&o.userData.enemy){ en=o.userData.enemy; break; } o=o.parent; }
      if(en&&!en.dead){ damageEnemy(en,CFG.player.dmg,h.point.x,h.point.z); send({k:'hm'}); }
      else spawnParticles(h.point.x,h.point.y,h.point.z,3,0x9a8a6a);
    }
    const from=origin.clone().add(dir.clone().multiplyScalar(0.6)); from.y-=0.15;
    addTracer(from,end,0xffd080);
  }

  M.hostUpdate=(dt)=>{
    const P=M.P2; if(!P) return;
    if(P.dead){
      if(S.phase==='night'&&P.respawnT>0){ P.respawnT-=dt; if(P.respawnT<=0) p2Respawn(60); }
      P.avatar.position.copy(P.pos);
      return;
    }
    const k=P.inp.k;
    P.yaw=P.inp.y; P.pitch=P.inp.p;
    const sp=(k&16)?CFG.player.sprint:CFG.player.walk;
    let fx=0,fz=0;
    const fwdX=-Math.sin(P.yaw), fwdZ=-Math.cos(P.yaw), rgtX=Math.cos(P.yaw), rgtZ=-Math.sin(P.yaw);
    if(k&1){fx+=fwdX;fz+=fwdZ;} if(k&4){fx-=fwdX;fz-=fwdZ;}
    if(k&8){fx+=rgtX;fz+=rgtZ;} if(k&2){fx-=rgtX;fz-=rgtZ;}
    const fl=Math.sqrt(fx*fx+fz*fz);
    if(fl>0){ fx/=fl; fz/=fl; P.pos.x+=fx*sp*dt; P.pos.z+=fz*sp*dt; }
    if((k&32)&&P.onGround){ P.vy=7; P.onGround=false; }
    P.vy-=20*dt; P.pos.y+=P.vy*dt;
    if(P.pos.y<=0){ P.pos.y=0; P.vy=0; P.onGround=true; }
    collidePlayer(P.pos);
    // shooting / reload
    P.fireCd-=dt;
    if(P.reloading>0){
      P.reloading-=dt;
      if(P.reloading<=0){ const take=Math.min(CFG.player.mag-P.ammo,P.reserve); P.ammo+=take; P.reserve-=take; }
    } else if(P.inp.f&&P.fireCd<=0){
      if(P.ammo>0) p2Shoot();
      else if(P.reserve>0){ P.reloading=CFG.player.reload; sfx('reload'); }
    }
    // extraction
    const inside=insideCampAt(P.pos.x,P.pos.z);
    if(inside&&!P.wasInside&&(P.carried.scrap||P.carried.artifacts||P.followers.length)) deposit(P);
    P.wasInside=inside;
    // drops
    for(let i=loots.length-1;i>=0;i--){
      const l=loots[i];
      if(l.kind==='drop'&&dist2(P.pos.x,P.pos.z,l.x,l.z)<1.3*1.3){
        addCarried('scrap',l.val,P); removeLoot(l);
      }
    }
    // anomalies + regen
    for(const a of anomalies){ if(dist2(P.pos.x,P.pos.z,a.x,a.z)<2.2*2.2) p2Hurt(8*dt); }
    if(S.phase==='day'&&inside&&S.time-P.lastHurt>5) P.hp=Math.min(CFG.player.hp,P.hp+5*dt);
    // followers
    let px=P.pos.x,pz=P.pos.z;
    for(const f of P.followers){
      const dx=px-f.x, dz=pz-f.z, d=Math.sqrt(dx*dx+dz*dz);
      if(d>2.6){ const step=Math.min(d-2.4,7*dt*(d>8?2.2:1)); f.x+=dx/d*step; f.z+=dz/d*step; }
      f.g.position.set(f.x,0,f.z); f.g.rotation.y=Math.atan2(dx,dz);
      px=f.x; pz=f.z;
    }
    P.avatar.position.copy(P.pos);
    P.avatar.rotation.y=P.yaw;
    P.avatar.visible=!P.dead;
  };

  // ---------- snapshots ----------
  function playerSnap(pos,yaw,pitch,hp,dead,ammo,reserve,rel,carried,fol,rt){
    return {x:+pos.x.toFixed(2),y:+pos.y.toFixed(2),z:+pos.z.toFixed(2),
      yaw:+yaw.toFixed(3),p:+pitch.toFixed(3),hp:Math.ceil(hp),d:dead?1:0,
      am:ammo,rs:reserve,rl:rel?1:0,cs:carried.scrap,ca:carried.artifacts,fl:fol,rt:+(rt||0).toFixed(1)};
  }
  M.hostTick=(dt)=>{
    if(S.phase!==M.lastPhase){
      if(S.phase==='day'&&M.P2){ M.P2.hp=CFG.player.hp; M.P2.ammo=CFG.player.mag; M.P2.reserve=CFG.player.reserve;
        if(M.P2.dead) p2Respawn(CFG.player.hp); }
      M.lastPhase=S.phase;
    }
    M.snapAcc+=dt;
    if(M.snapAcc<1/15) return;
    M.snapAcc=0;
    const P=M.P2;
    const fo=S.followers.map(f=>({x:+f.x.toFixed(1),z:+f.z.toFixed(1),o:0}));
    if(P) P.followers.forEach(f=>fo.push({x:+f.x.toFixed(1),z:+f.z.toFixed(1),o:1}));
    send({t:'snap',
      ph:S.phase,day:S.day,tm:S.dayTimer,nt:S.night.timer,nw:S.night.wave,ntot:S.night.total,stol:S.night.stolen,
      noise:S.noise,fw:S.forecastWaves,stash:{s:S.stash.scrap,a:S.stash.artifacts},res:S.residents,
      kl:S.stats.kills,pau:S.paused?1:0,rc:residentMeshes.length,
      pl:[playerSnap(playerRoot.position,S.yaw,S.pitch,S.hp,S.dead,S.ammo,S.reserve,S.reloading>0,S.carried,S.followers.length,S.respawnT),
          P?playerSnap(P.pos,P.yaw,P.pitch,P.hp,P.dead,P.ammo,P.reserve,P.reloading>0,P.carried,P.followers.length,P.respawnT):null],
      en:enemies.map(e=>{ if(!e.id)e.id=++M.eid;
        return {i:e.id,tp:e.type,x:+e.g.position.x.toFixed(2),z:+e.g.position.z.toFixed(2),ry:+e.g.rotation.y.toFixed(2),hp:Math.ceil(e.hp)}; }),
      lo:loots.map(l=>{ if(!l.id)l.id=++M.eid; return {i:l.id,k:l.kind,x:+l.x.toFixed(1),z:+l.z.toFixed(1),v:l.val}; }),
      wa:walls.map(w=>[w.alive?1:0,Math.round(w.hp)]),
      ga:gate.alive?1:0, pa:pads.map(p=>p.built?1:0), fo
    });
  };

  // ---------- host wiring ----------
  function coopLine(t){ const el=$('coopline'); el.style.display='block'; el.textContent=t; }
  function coopStatus(t){ const el=$('coop-status'); if(el) el.textContent=t; }
  function inviteNote(){
    const el=$('invite-note'); if(!el||!M.hostId) return;
    const q='?join='+encodeURIComponent(M.hostId)+'&seed='+WORLD_SEED;
    if(location.protocol==='file:'){
      el.innerHTML='⚠ Игра открыта с диска (file://) — эта ссылка работает <b>только на этом компьютере</b> (тест во второй вкладке).<br>'+
        'Играть с другом по сети: запусти <b>start-server.bat</b> (друг в той же Wi-Fi сети) или выложи папку на статический хостинг '+
        '(Netlify Drop / GitHub Pages / itch.io) — тогда ссылка станет https://… и её можно отправить кому угодно.<br>'+
        'Если у друга своя копия игры: пусть откроет свой index.html и допишет в адресную строку <b>'+q+'</b><br>'+
        'Комната живёт, только пока эта вкладка хоста открыта.<br>Друг может не открывать ссылку, а вставить её в поле «Есть приглашение?» на стартовом экране своей игры.';
    } else {
      el.innerHTML='Комната живёт, пока эта вкладка открыта. Друг открывает ссылку в браузере — или вставляет её в поле «Есть приглашение?» на стартовом экране.';
    }
  }
  function wireHost(c){
    c.on('data',d=>{
      if(!d||!d.t) return;
      if(d.t==='hello'){ addP2(); send({t:'wel'}); return; }
      if(!M.P2) return;
      if(d.t==='in'){ M.P2.inp=d; }
      else if(d.t==='act'){
        if(d.a==='interact') tryInteract(M.P2);
        else if(d.a==='reload'){ const P=M.P2; if(P.ammo<CFG.player.mag&&P.reserve>0&&P.reloading<=0){ P.reloading=CFG.player.reload; sfx('reload'); } }
        else if(d.a==='respawn'){ if(M.P2.waitRespawn) p2Respawn(CFG.player.hp); }
        else if(d.a==='nextday'){ if(S.phase==='dawn'){ hideScreens(); startDay(S.day+1); } }
        else if(d.a==='endless'){ if(S.phase==='dawn'){ S.endless=true; hideScreens(); startDay(8); } }
      }
    });
    c.on('close',()=>{ if(M.conn===c){ M.conn=null; removeP2(); } });
    c.on('error',()=>{ if(M.conn===c){ M.conn=null; removeP2(); } });
  }
  M.startHost=(onReady)=>{
    let tries=0;
    function create(){
      const id='rz-'+Math.random().toString(36).slice(2,8);
      M.peer=new Peer(id,{debug:0});
      M.peer.on('open',pid=>{
        M.hostId=pid;
        M.link=location.origin+location.pathname+'?join='+encodeURIComponent(pid)+'&seed='+WORLD_SEED;
        M.hostActive=true;
        onReady(true);
      });
      M.peer.on('connection',c=>{
        if(M.conn&&M.conn.open){ try{c.close();}catch(e){} return; }
        M.conn=c; wireHost(c);
      });
      M.peer.on('error',e=>{
        if(e.type==='unavailable-id'&&tries<3){ tries++; try{M.peer.destroy();}catch(_){} create(); }
        else if(!M.hostActive) onReady(false,e.type);
        else toast('Сетевая ошибка: '+e.type,'bad');
      });
    }
    create();
  };

  // ---------- client ----------
  const emap=new Map(), lmap=new Map();
  function setJoinStatus(t,err){
    $('join-status').textContent=t;
    $('btn-join-solo').style.display=err?'inline-block':'none';
    $('btn-join-retry').style.display=err?'inline-block':'none';
  }
  function lost(msg){
    M.clientActive=false; S.running=false; S.modal=true;
    $('join').style.display='flex';
    setJoinStatus(msg,true);
  }
  function removeEnemyMirror(en){
    enemyRoot.remove(en.g);
    const i=enemies.indexOf(en); if(i>=0) enemies.splice(i,1);
    emap.delete(en.id);
  }
  function makeFollowerMesh(){
    const g=new THREE.Group();
    const body=new THREE.Mesh(new THREE.CylinderGeometry(0.26,0.32,0.95,7),
      new THREE.MeshLambertMaterial({color:0xb06a2a,emissive:0xff8a30,emissiveIntensity:0.25}));
    body.position.y=0.75;
    const head=new THREE.Mesh(new THREE.SphereGeometry(0.2,8,8),lam(0xd8b89a)); head.position.y=1.45;
    g.add(body,head); scene.add(g);
    return g;
  }
  function applySnap(s){
    M.lastSnap=S.time;
    if(!M.entered){
      M.entered=true; M.clientActive=true; S.running=true;
      hideScreens(); $('hud').style.display='block';
      coopLine('КООП: ты клиент · мир ведёт хост');
      toast('Ты в коопе! Общий лагерь и оборона','good');
      toast('Кликни по экрану, чтобы захватить мышь');
      M.hostAvatar=makeAvatar(0xb06a2a,'ХОСТ');
    }
    if(s.pau&&!M.wasPau) toast('Хост на паузе');
    M.wasPau=!!s.pau;
    S.phase=s.ph; S.day=s.day; S.dayTimer=s.tm;
    envTarget=S.phase==='night'?'night':'day';
    S.night.timer=s.nt; S.night.wave=s.nw; S.night.total=s.ntot; S.night.stolen=s.stol;
    S.noise=s.noise; S.forecastWaves=s.fw;
    S.stash.scrap=s.stash.s; S.stash.artifacts=s.stash.a;
    S.residents=s.res; S.stats.kills=s.kl;
    $('hud-day').textContent='ДЕНЬ '+s.day+(s.day>7?' · ∞':'');
    // own player (index 1)
    const me=s.pl[1];
    if(me){
      S.hp=me.hp; S.ammo=me.am; S.reserve=me.rs; S.reloading=me.rl?1:0;
      S.carried.scrap=me.cs; S.carried.artifacts=me.ca;
      S.dead=!!me.d; S.respawnT=me.rt;
      const p=playerRoot.position;
      const err=Math.sqrt(dist2(p.x,p.z,me.x,me.z));
      if(err>2.5){ p.set(me.x,me.y,me.z); }
      else { p.x+=(me.x-p.x)*0.25; p.z+=(me.z-p.z)*0.25; p.y+=(me.y-p.y)*0.35; }
    }
    // host avatar
    const h=s.pl[0];
    if(h&&M.hostAvatar){ M.hostAvatar.position.set(h.x,h.y,h.z); M.hostAvatar.rotation.y=h.yaw; M.hostAvatar.visible=!h.d; }
    // walls / gate / pads
    s.wa.forEach((w,i)=>{
      const wall=walls[i]; if(!wall) return;
      wall.alive=!!w[0]; wall.hp=w[1];
      wall.mesh.visible=wall.alive; wall.rubble.visible=!wall.alive;
    });
    gate.alive=!!s.ga; gate.door.visible=gate.alive;
    s.pa.forEach((b,i)=>{ if(b&&!pads[i].built) buildTurret(pads[i]); });
    // residents
    while(residentMeshes.length<s.rc) makeResidentMesh();
    while(residentMeshes.length>s.rc){ const r=residentMeshes.pop(); scene.remove(r.g); }
    refreshResidentPosts();
    // enemies
    const seenE=new Set();
    for(const e of s.en){
      seenE.add(e.i);
      let en=emap.get(e.i);
      if(!en){ en=makeEnemy(e.tp,e.x,e.z); en.id=e.i; emap.set(e.i,en); }
      en.tx=e.x; en.tz=e.z; en.try=e.ry; en.hp=e.hp;
    }
    for(const [id,en] of [...emap]) if(!seenE.has(id)) removeEnemyMirror(en);
    // loot
    const seenL=new Set();
    for(const l of s.lo){
      seenL.add(l.i);
      let lo=lmap.get(l.i);
      if(!lo){
        if(l.k==='crate') makeCrate(l.x,l.z);
        else if(l.k==='artifact') makeArtifact(l.x,l.z);
        else if(l.k==='survivor') makeSurvivor(l.x,l.z);
        else makeDrop(l.x,l.z);
        lo=loots[loots.length-1]; lo.id=l.i; lmap.set(l.i,lo);
      }
      lo.val=l.v; lo.x=l.x; lo.z=l.z;
      lo.mesh.position.x=l.x; lo.mesh.position.z=l.z;
      if(l.k==='drop') lo.mesh.position.y=0.3;
    }
    for(const [id,lo] of [...lmap]) if(!seenL.has(id)){ removeLoot(lo); lmap.delete(id); }
    // followers mirror
    while(M.mfol.length<s.fo.length) M.mfol.push({g:makeFollowerMesh(),x:0,z:0});
    while(M.mfol.length>s.fo.length){ const f=M.mfol.pop(); scene.remove(f.g); }
    s.fo.forEach((f,i)=>{ const m=M.mfol[i]; m.x=f.x; m.z=f.z; m.g.position.set(f.x,0,f.z); });
  }
  function onFx(d){
    switch(d.k){
      case 'tr': addTracer(V3(d.f[0],d.f[1],d.f[2]),V3(d.t[0],d.t[1],d.t[2]),d.c); break;
      case 's': sfx(d.n); break;
      case 'to': toast(d.msg,d.cls); break;
      case 'ba': banner(d.main,d.sub); break;
      case 'p': spawnParticles(d.x,d.y,d.z,d.n,d.c); break;
      case 'hm': { const hm=$('hitmarker'); hm.style.opacity='1'; setTimeout(()=>hm.style.opacity='0',90); break; }
      case 'hurt': S.lastHurt=S.time; break;
      case 'death': $('death-stats').innerHTML=d.rows; showScreen('modal-death'); break;
      case 'dawn':
        if(d.win){ $('win-stats').innerHTML=d.rows; showScreen('modal-win'); }
        else {
          $('dawn-title').textContent=d.title; $('dawn-sub').textContent=d.sub;
          $('dawn-stats').innerHTML=d.rows;
          $('btn-nextday').textContent='НАЧАТЬ ДЕНЬ '+(d.day+1)+' (ждём хоста)';
          showScreen('modal-dawn');
        }
        break;
    }
  }
  M.tryJoin=(hostId)=>{
    setJoinStatus(location.protocol==='file:'
      ? 'Соединяемся… (игра открыта с диска — для рукопожатия нужен интернет, а хост должен держать вкладку открытой)'
      : 'Соединяемся с сигнальным сервером…');
    M.peer=new Peer({debug:0});
    M.peer.on('open',()=>{
      setJoinStatus('Рукопожатие с хостом…');
      const c=M.peer.connect(hostId,{reliable:true});
      M.conn=c;
      c.on('open',()=>{ c.send({t:'hello'}); setJoinStatus('Ждём состояние мира…'); });
      c.on('data',d=>{
        if(!d) return;
        if(d.t==='snap') applySnap(d);
        else if(d.t==='wel') setJoinStatus('Хост принял. Загружаем мир…');
        else onFx(d);
      });
      c.on('close',()=>lost('Хост закрыл соединение.'));
      c.on('error',()=>lost('Ошибка соединения с хостом.'));
    });
    M.peer.on('error',e=>{
      if(e.type==='peer-unavailable') lost('Хост не в сети. Комната живёт, только пока вкладка хоста открыта — попроси хоста создать новую ссылку и используй её сразу.');
      else lost('Нет связи с сигнальным сервером ('+e.type+'). Для рукопожатия нужен интернет.');
    });
  };
  M.clientFrame=(dt)=>{
    // local prediction of own movement
    if(!S.dead){
      const sp=(keys['ShiftLeft']||keys['ShiftRight'])?CFG.player.sprint:CFG.player.walk;
      let fx=0,fz=0;
      const fwdX=-Math.sin(S.yaw), fwdZ=-Math.cos(S.yaw), rgtX=Math.cos(S.yaw), rgtZ=-Math.sin(S.yaw);
      if(keys['KeyW']){fx+=fwdX;fz+=fwdZ;} if(keys['KeyS']){fx-=fwdX;fz-=fwdZ;}
      if(keys['KeyD']){fx+=rgtX;fz+=rgtZ;} if(keys['KeyA']){fx-=rgtX;fz-=rgtZ;}
      const fl=Math.sqrt(fx*fx+fz*fz);
      const p=playerRoot.position;
      if(fl>0){ fx/=fl; fz/=fl; p.x+=fx*sp*dt; p.z+=fz*sp*dt; }
      if(keys['Space']&&S.onGround){ S.vy=7; S.onGround=false; }
      S.vy-=20*dt; p.y+=S.vy*dt;
      if(p.y<=0){ p.y=0; S.vy=0; S.onGround=true; }
      collidePlayer(p);
      playerRoot.rotation.y=S.yaw; camera.rotation.x=S.pitch;
      // cosmetic fire feedback
      M.cFireCd-=dt;
      if(S.firing&&S.ammo>0&&S.reloading<=0&&M.cFireCd<=0){
        M.cFireCd=CFG.player.fireCd;
        muzzleLight.intensity=2.2; setTimeout(()=>muzzleLight.intensity=0,45);
        gun.position.z+=0.06;
      }
      gun.position.z+=(-0.55-gun.position.z)*Math.min(1,dt*10);
      gun.position.y=-0.26+(fl>0?Math.sin(S.time*10)*0.012:0);
    }
    // send inputs @30Hz
    M.inpAcc+=dt;
    if(M.inpAcc>=1/30){
      M.inpAcc=0;
      let k=0;
      if(keys['KeyW'])k|=1; if(keys['KeyA'])k|=2; if(keys['KeyS'])k|=4; if(keys['KeyD'])k|=8;
      if(keys['ShiftLeft']||keys['ShiftRight'])k|=16; if(keys['Space'])k|=32;
      send({t:'in',k,y:+S.yaw.toFixed(3),p:+S.pitch.toFixed(3),f:S.firing?1:0});
    }
    // smooth enemy mirrors + cosmetics
    for(const en of enemies){
      if(en.tx===undefined) continue;
      const g=en.g, kk=Math.min(1,dt*12);
      g.position.x+=(en.tx-g.position.x)*kk;
      g.position.z+=(en.tz-g.position.z)*kk;
      let dy=en.try-g.rotation.y;
      while(dy>Math.PI)dy-=Math.PI*2; while(dy<-Math.PI)dy+=Math.PI*2;
      g.rotation.y+=dy*kk;
      en.phase+=dt*en.t.speed*1.6;
      const sw=Math.sin(en.phase)*0.5;
      en.legs[0].rotation.x=sw; en.legs[1].rotation.x=-sw; en.legs[2].rotation.x=-sw; en.legs[3].rotation.x=sw;
    }
    // turret aiming (cosmetic)
    for(const pad of pads){
      if(!pad.built) continue;
      let best=null,bd=32*32;
      for(const e of enemies){
        const d=dist2(pad.top.x,pad.top.z,e.g.position.x,e.g.position.z);
        if(d<bd){bd=d;best=e;}
      }
      if(best) pad.turret.head.lookAt(best.g.position.x,pad.top.y+0.65,best.g.position.z);
    }
  };
  M.clientTick=(dt)=>{
    if(M.entered&&S.time-M.lastSnap>6){ lost('Связь с хостом потеряна (таймаут).'); return; }
    // auto-hide modals when host advances
    if($('modal-death').style.display==='flex'&&!S.dead) hideScreens();
    if($('modal-dawn').style.display==='flex'&&S.phase==='day') hideScreens();
    if($('modal-win').style.display==='flex'&&S.phase==='day') hideScreens();
  };
  M.sendAct=(a)=>send({t:'act',a});

  // ---------- UI wiring ----------
  $('btn-coop').onclick=()=>{
    initAudio(); if(AC&&AC.state==='suspended') AC.resume();
    $('btn-coop').textContent='СОЗДАЁМ КОМНАТУ…';
    M.startHost((ok,err)=>{
      if(ok){
        $('invite').style.display='block';
        $('invite-link').value=M.link;
        inviteNote();
        coopStatus('Ждём напарника… Отправь ссылку другу.');
        coopLine('КООП: ждём напарника (ссылка в паузе Esc)');
        S.running=true; hideScreens(); $('hud').style.display='block';
        startDay(1); requestLock();
        toast('Комната создана! Ссылка-приглашение — в паузе (Esc)','good');
      } else {
        $('btn-coop').textContent='СОЗДАТЬ КООП-ССЫЛКУ';
        toast('Не удалось создать комнату ('+(err||'сеть')+'). Можно играть соло.','bad');
      }
    });
  };
  $('btn-copy').onclick=()=>{
    const inp=$('invite-link');
    const done=()=>{ $('btn-copy').textContent='СКОПИРОВАНО ✓'; setTimeout(()=>$('btn-copy').textContent='КОПИРОВАТЬ',1500); };
    if(navigator.clipboard&&navigator.clipboard.writeText){
      navigator.clipboard.writeText(M.link).then(done).catch(()=>{ inp.select(); document.execCommand('copy'); done(); });
    } else { inp.select(); document.execCommand('copy'); done(); }
  };
  // modal buttons: client sends requests to host instead of acting locally
  [['btn-respawn','respawn'],['btn-nextday','nextday'],['btn-endless','endless']].forEach(([id,act])=>{
    const el=$(id), old=el.onclick;
    el.onclick=()=>{ if(M.clientActive){ M.sendAct(act); if(act!=='respawn') el.textContent='ЖДЁМ ХОСТА…'; } else old(); };
  });
  // paste-to-join: works inside itch.io iframe (query params don't propagate there),
  // on file://, anywhere. We navigate THIS frame to itself with join+seed params,
  // so the world rebuilds with the host's seed before connecting.
  $('btn-join-paste').onclick=()=>{
    const v=$('join-input').value.trim();
    if(!v) return;
    let join=null, seed=null;
    try{
      const q=v.includes('?')?v.split('?')[1]:v;
      const p=new URLSearchParams(q);
      join=p.get('join'); seed=p.get('seed');
    }catch(e){}
    if(!join && /^rz-[a-z0-9]{4,12}$/i.test(v)) join=v;
    if(!join){ toast('Не вижу код комнаты (rz-…) в ссылке','bad'); return; }
    if(!seed){ toast('Нужна полная ссылка с &seed=… — попроси хоста скопировать её целиком','bad'); return; }
    const base=location.href.split('?')[0].split('#')[0];
    location.assign(base+'?join='+encodeURIComponent(join)+'&seed='+encodeURIComponent(seed));
  };
  $('join-input').addEventListener('keydown',e=>{ if(e.key==='Enter') $('btn-join-paste').click(); e.stopPropagation(); });
  $('btn-join-solo').onclick=()=>{ $('join').style.display='none'; $('start').style.display='flex'; };
  $('btn-join-retry').onclick=()=>location.reload();

  // auto-join from invite link
  const joinId=new URLSearchParams(location.search).get('join');
  if(joinId){
    $('start').style.display='none';
    $('join').style.display='flex';
    S.modal=true;
    M.tryJoin(joinId);
  }
  return M;
})();
