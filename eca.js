/* =========================================================================
   SUBVENTION ECA — « Sécurisation électrique »
   -------------------------------------------------------------------------
   Programme ECA Vaud (participations financières exceptionnelles incendie) :
   suppression du schéma III et/ou remplacement des conducteurs à isolation
   textile/plastique.

   Le rapport SEVJ DÉCRIT et DOCUMENTE les travaux : il ne chiffre rien et ne
   se prononce pas sur l'éligibilité — c'est l'ECA qui décide, sur la base des
   pièces jointes (offre, facture finale, rapport OIBT, protocole d'essai et de
   mesure, RaSi de l'organe de contrôle).

   Le technicien charge les PDF, prend les photos avant/après → l'app remplit
   ce qu'elle peut lire dans les PDF et exporte UN PDF : rapport technique SEVJ
   + pièces du dossier en annexe.

   Stockage : texte → localStorage ; photos + PDF → IndexedDB (gros volumes).
   La signature n'est jamais enregistrée (comme partout dans l'app).
   ========================================================================= */
(function(){
'use strict';

const ECA_DRAFT = 'sevj_eca_v1';
const ECA_DB = 'sevj-eca', ECA_STORE = 'f';
const ECA_DEBUT = '2026-06-01', ECA_FIN = '2029-05-31';
const ECA_MAIL = 'participation.financiere@eca-vaud.ch';
const SEVJ_AUTORISATION = 'I-01303-3';      // autorisation d'installer SEVJ (registre ESTI)
const SEVJ_RESP_TECH = 'Gabriel Hodel';       // responsable technique inscrit au registre ESTI
/* ordre = ordre des annexes dans le PDF */
const DOCS = {
  oibt:     {annexe:'Dernier rapport de contrôle OIBT'},
  protocole:{annexe:'Protocole d\'essai et de mesure (première vérification)'},
  rasi:     {annexe:'Rapport de sécurité (organe de contrôle)'},
  offre:    {annexe:'Offre'},
  facture:  {annexe:'Facture finale'},
  paiement: {annexe:'Justificatif de paiement'}
};
const SIMPLE = ['ref','objet','objAdr','objNpa','parcelle','noEca','police','affect','nbLog',
  'reqNom','reqAdr','reqNpa','reqTel','reqMail','statut','tva',
  'annee','descAvant','oibtDate','oibtNo','oibtOrgane','oibtDefauts',
  'debut','fin','offNo','offDate','facNo','facDate',
  'protoDate','rasiNo','rasiDate','ctrl','autor','resp','remarque',
  'dcEnt','dcDesc','dcObjet','dcProprio'];
const CHECKS = ['sch3','textile','plastique','annexes','dcJoindre'];
const DC_ENT = 'SEVJ - Société Electrique de la Vallée de Joux SA, Rue du Pont Neuf 24, 1341 L\'Orient';

/* fichiers lourds (gardés en mémoire + IndexedDB) */
const F = { photos:{avant:[], apres:[]}, pdfs:{} };   // pdfs[k] = {name, buf:Uint8Array}

/* Signataire : le responsable technique, déverrouillé par SON mot de passe
   (compte « personne du métier » PERSONNES_METIER, comme l'avis de suppression OIBT). */
let SIGNATAIRE = null;   // {name, ini} une fois déverrouillé — jamais enregistré
function respTech(){
  const L=(typeof PERSONNES_METIER!=='undefined')?PERSONNES_METIER:[];
  return L.find(p=>p.ini==='GH') || null;
}
const nomPropre = n => String(n||'').replace(/\s*\(.*\)\s*$/,'');
async function signUnlock(){
  const msg=$('#ecaSigMsg'), pw=$('#ecaSigPw');
  if(SIGNATAIRE){ signLock(); return; }
  const p=respTech();
  if(!p){ if(msg){ msg.className='msg err'; msg.textContent='Compte du responsable technique introuvable.'; } return; }
  const h=await hashPw(pw?pw.value:'');
  if(h!==p.hash){ if(msg){ msg.className='msg err'; msg.textContent='Mot de passe incorrect.'; } return; }
  SIGNATAIRE={name:nomPropre(p.name), ini:p.ini};
  if(pw) pw.value='';
  if(msg){ msg.className='msg ok'; msg.textContent='Déverrouillé ✓ — '+SIGNATAIRE.name+' signe ci-dessous.'; }
  renderSign();
}
function signLock(){
  SIGNATAIRE=null;
  const s=document.querySelector('.sigpad[data-sig="eca"]'); if(s&&s._sig) s._sig.clear();
  const msg=$('#ecaSigMsg'); if(msg){ msg.className='msg'; msg.textContent=''; }
  renderSign();
}
function renderSign(){
  const box=$('#ecaSigBox'), btn=$('#ecaSigBtn');
  if(box) box.hidden=!SIGNATAIRE;
  if(btn) btn.textContent = SIGNATAIRE ? '🔒 Verrouiller' : '🔓 Déverrouiller la signature';
  const p=respTech(); const nom=SIGNATAIRE?SIGNATAIRE.name:(p?nomPropre(p.name):'Gabriel Hodel');
  ['#ecaSigNom','#ecaSigLbl'].forEach(s=>{ const e=$(s); if(e) e.textContent=nom; });
}

const q  = id => document.getElementById('eca'+id.charAt(0).toUpperCase()+id.slice(1));
const val = id => { const e=q(id); return e ? (e.type==='checkbox' ? e.checked : (e.value||'').trim()) : ''; };
const setv = (id,v)=>{ const e=q(id); if(!e) return; if(e.type==='checkbox') e.checked=!!v; else e.value = v==null?'':v; };
const setIfEmpty = (id,v)=>{ const e=q(id); if(e && v && !e.value.trim()){ e.value=v; e.classList.add('eca-auto'); return true; } return false; };

/* ---------------- Dates ---------------- */
function dCH(iso){ if(!iso) return ''; const [y,m,d]=iso.split('-'); return d+'.'+m+'.'+y; }
function addMonths(iso, n){
  if(!iso) return ''; const [y,m,d]=iso.split('-').map(Number);
  const t=new Date(Date.UTC(y, m-1+n, d)); return t.toISOString().slice(0,10);
}
function isoFromCH(s){
  const m=String(s||'').match(/(\d{1,2})[.\/](\d{1,2})[.\/](\d{4}|\d{2})(?!\d)/); if(!m) return '';
  let y=+m[3]; if(y<100) y+=2000; const mo=+m[2], d=+m[1];
  if(mo<1||mo>12||d<1||d>31) return '';
  return y+'-'+String(mo).padStart(2,'0')+'-'+String(d).padStart(2,'0');
}

/* ======================================================================
   LECTURE DES PDF (offre / facture / rapport OIBT / protocole / RaSi)
   Heuristiques prudentes : on ne remplit QUE les champs vides, en les
   surlignant, et le technicien vérifie.
   ====================================================================== */
async function pdfLignes(buf){
  const doc = await pdfjsLib.getDocument({data:buf.slice(0)}).promise;
  const out=[];
  for(let p=1; p<=doc.numPages; p++){
    const page=await doc.getPage(p); const tc=await page.getTextContent();
    const frags=tc.items.filter(it=>it.str && it.str.trim()).map(it=>({x:it.transform[4], y:it.transform[5], t:it.str}));
    frags.sort((a,b)=> b.y-a.y || a.x-b.x);
    let cur=null;
    frags.forEach(f=>{
      if(cur && Math.abs(cur.y-f.y)<=3){ cur.f.push(f); }
      else { cur={y:f.y, f:[f]}; out.push(cur); }
    });
  }
  return out.map(l=> l.f.sort((a,b)=>a.x-b.x).map(f=>f.t).join(' ').replace(/\s+/g,' ').trim()).filter(Boolean);
}
function lireNo(lignes, motsCles){
  const re1=new RegExp('(?:'+motsCles+')\\s*(?:n[°o]\\.?|no\\.?|nr\\.?|num[ée]ro|#)?\\s*[:\\-]?\\s*([A-Z]{0,4}[\\-\\/]?\\d[\\w\\-\\/.]{2,})','i');
  const re2=new RegExp('n[°o]\\.?\\s*(?:de\\s*)?(?:'+motsCles+')\\s*[:\\-]?\\s*([\\w\\-\\/.]{3,})','i');
  for(const l of lignes){ const m=l.match(re2)||l.match(re1); if(m) return m[1].replace(/[.,;:]$/,''); }
  return '';
}
function lireDate(lignes, motsCles){
  if(motsCles){ const re=new RegExp(motsCles,'i');
    for(const l of lignes){ if(re.test(l)){ const d=isoFromCH(l); if(d) return d; } } }
  for(const l of lignes){ const d=isoFromCH(l); if(d && d>'2000') return d; }
  return '';
}
function lireInst(lignes){
  for(const l of lignes){ const m=l.match(/INST[\s\-_]?(\d{2})[\s\-_]?(\d{3,5})/i); if(m) return 'INST-'+m[1]+'-'+m[2]; }
  return '';
}
/* Adresse du client : 1ʳᵉ ligne « NPA Localité » qui n'est pas SEVJ (1341 L'Orient) */
function lireAdresse(lignes){
  for(let i=0;i<lignes.length;i++){
    const l=lignes[i];
    const m=l.match(/\b(1\d{3}|2\d{3})\s+([A-ZÀ-Ý][A-Za-zÀ-ÿ'’.\- ]{2,40})$/);
    if(!m) continue;
    if(/1341|Pont-Neuf|sevj|Société Énergétique|Energ[ée]tique/i.test(l+' '+(lignes[i-1]||''))) continue;
    const rue=(lignes[i-1]||'').trim();
    const nom=(lignes[i-2]||'').trim();
    return { npa:(m[1]+' '+m[2]).trim(), rue:/\d/.test(rue)||/rue|chemin|route|avenue|ch\.|rte|place|grand/i.test(rue)?rue:'',
             nom: nom && !/\d{2}\.\d{2}|facture|offre|date|page/i.test(nom) ? nom : '' };
  }
  return null;
}
function lireMentionsOibt(lignes){
  const t=lignes.join(' ');
  return {
    sch3: /sch[ée]ma\s*(?:de\s*mise\s*au\s*neutre\s*)?(?:iii|3)\b|mise au neutre\s*(?:selon le\s*)?(?:sch[ée]ma\s*)?(?:iii|3)\b|\btn[\-\s]?c\b/i.test(t),
    textile: /coton|textile|tissu/i.test(t),
    plastique: /isolation\s+(?:en\s+)?plastique|conducteurs?\s+(?:à|a)\s+isolation\s+plastique|\bplastique\b/i.test(t)
  };
}

async function analyser(k){
  const p=F.pdfs[k]; if(!p || !window.pdfjsLib) return;
  let L=[]; try{ L=await pdfLignes(p.buf); }catch(e){ etatDoc(k,'⚠️ PDF illisible — saisis les infos à la main.'); return; }
  if(!L.length){ etatDoc(k,'Joint en annexe. Aucun texte lisible (PDF scanné) — saisis les infos à la main.'); return; }
  const lus=[];
  const ok=(lbl,v)=>{ if(v) lus.push(lbl); };
  const inst=lireInst(L); ok('réf. '+inst, inst && setIfEmpty('ref', inst));
  if(k==='offre' || k==='facture'){
    const a=lireAdresse(L);
    if(a){ ok('client', setIfEmpty('reqNom', a.nom)); ok('adresse', setIfEmpty('reqAdr', a.rue)); setIfEmpty('reqNpa', a.npa);
      if(!val('objAdr') && a.rue){ setIfEmpty('objAdr', a.rue); setIfEmpty('objNpa', a.npa); } }
    const pre = k==='offre' ? 'off' : 'fac';
    const no=lireNo(L, k==='offre'?'offre|devis':'facture'); ok('n° '+no, no && setIfEmpty(pre+'No', no));
    const d=lireDate(L,'date|'+(k==='offre'?'offre':'facture')+'|l.orient|le \\d'); ok('date '+dCH(d), d && setIfEmpty(pre+'Date', d));
  }
  if(k==='oibt'){
    const m=lireMentionsOibt(L);
    if(m.sch3){ setv('sch3',true); lus.push('schéma III'); }
    if(m.textile){ setv('textile',true); lus.push('conducteurs textile'); }
    if(m.plastique){ setv('plastique',true); lus.push('conducteurs plastique'); }
    const no=lireNo(L,'rapport(?: de (?:contr[ôo]le|s[ée]curit[ée]))?|contr[ôo]le'); ok('n° '+no, no && setIfEmpty('oibtNo', no));
    const d=lireDate(L,'contr[ôo]le|date'); ok('date '+dCH(d), d && setIfEmpty('oibtDate', d));
    if(!m.sch3 && !m.textile && !m.plastique) lus.push('⚠️ aucune mention « schéma III / textile / plastique » trouvée');
  }
  if(k==='protocole'){
    const d=lireDate(L,'date|v[ée]rification'); ok('date '+dCH(d), d && setIfEmpty('protoDate', d));
  }
  if(k==='rasi'){
    const no=lireNo(L,'rapport de s[ée]curit[ée]|rasi|rapport'); ok('n° '+no, no && setIfEmpty('rasiNo', no));
    const d=lireDate(L,'date|contr[ôo]le'); ok('date '+dCH(d), d && setIfEmpty('rasiDate', d));
  }
  etatDoc(k, (lus.length ? '✓ Lu : '+lus.join(' · ') : 'Joint en annexe. Rien de reconnu automatiquement — complète à la main si besoin.'));
  maj(); save();
}

/* ======================================================================
   INTERFACE
   ====================================================================== */
function etatDoc(k, msg){ const e=document.querySelector(`[data-eca-doc="${k}"] .eca-doc-msg`); if(e) e.textContent=msg||''; }
function renderDocs(){
  document.querySelectorAll('[data-eca-doc]').forEach(box=>{
    const k=box.dataset.ecaDoc, p=F.pdfs[k];
    box.classList.toggle('on', !!p);
    box.querySelector('.eca-doc-name').textContent = p ? p.name : 'aucun fichier';
    box.querySelector('.eca-doc-rm').hidden = !p;
    const bt=box.querySelector('.eca-doc-btn'); if(bt){ const ic=bt.querySelector('.uico'); bt.textContent = p ? 'Remplacer' : 'Charger'; if(ic) bt.prepend(ic); }
  });
}
async function chargerDoc(k, file){
  if(!file) return;
  if(!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)){ alert('Choisis un fichier PDF.'); return; }
  const buf=new Uint8Array(await file.arrayBuffer());
  F.pdfs[k]={name:file.name, buf};
  renderDocs(); etatDoc(k,'Lecture…'); dbSave();
  await analyser(k);
}
function retirerDoc(k){ delete F.pdfs[k]; renderDocs(); etatDoc(k,''); dbSave(); maj(); }

/* Protocole d'essai et de mesure saisi dans l'app (onglet 📟) → annexe */
async function protocoleDepuisApp(){
  if(typeof collectProto!=='function' || typeof buildProtoPDF!=='function'){ alert('Module Protocole indisponible.'); return; }
  const d=collectProto();
  if(!d.rows || !d.rows.length){ alert("Le protocole de l'app est vide.\n\nRemplis d'abord « 📟 Protocole d'essai et de mesure » (accueil), puis reviens ici."); return; }
  if(!d.sigProto && !confirm("Le protocole n'est pas signé (la signature n'est pas conservée entre deux ouvertures).\n\nLe joindre quand même ?")) return;
  try{
    const buf=new Uint8Array(buildProtoPDF(d).output('arraybuffer'));
    F.pdfs.protocole={name:'Protocole '+(d.noInstall||d.objet||'')+'.pdf', buf};
    if(d.execDate) setIfEmpty('protoDate', d.execDate);
    renderDocs(); dbSave(); maj(); save();
    etatDoc('protocole','✓ Protocole de l\'app joint ('+d.rows.length+' groupe'+(d.rows.length>1?'s':'')+').');
  }catch(e){ alert('Protocole indisponible : '+e.message); }
}

/* ---- Photos ---- */
function renderPhotos(cle){
  const g=document.querySelector(`[data-eca-grid="${cle}"]`); if(!g) return; g.innerHTML='';
  F.photos[cle].forEach((p,i)=>{
    const d=el('div','ph eca-ph');
    d.innerHTML=`<img src="${p.data}" alt=""><button type="button" title="Supprimer">×</button>`
      +`<input type="text" placeholder="Légende" value="${esc(p.leg||'')}">`;
    d.querySelector('button').onclick=()=>{ F.photos[cle].splice(i,1); renderPhotos(cle); dbSave(); maj(); };
    d.querySelector('input').oninput=e=>{ p.leg=e.target.value; dbSaveLater(); };
    g.appendChild(d);
  });
  const n=document.querySelector(`[data-eca-count="${cle}"]`); if(n) n.textContent = F.photos[cle].length ? '('+F.photos[cle].length+')' : '';
}
async function ajouterPhotos(cle, files){
  for(const f of files){ if(!f.type.startsWith('image/')) continue;
    try{ F.photos[cle].push({data:await compressImage(f), leg:''}); }catch(e){} }
  renderPhotos(cle); dbSave(); maj();
}


/* ======================================================================
   DÉPÔT GROUPÉ : plusieurs PDF d'un coup, reconnus et rangés automatiquement
   ====================================================================== */
const DOC_NOMS = {offre:'Offre', facture:'Facture finale', paiement:'Preuve de paiement', protocole:'Protocole d\'essai', oibt:'Rapport OIBT (externe)', rasi:'RaSi (externe)'};
function typeParNom(n){
  n=String(n||'').toLowerCase();
  if(/rasi|s[ée]curit/.test(n)) return 'rasi';
  if(/protocol|proc[eè]s.?verbal|\bpv[\s_\-]/.test(n)) return 'protocole';
  if(/paiement|virement|quittance|re[çc]u|payment|d[ée]bit|e-?banking/.test(n)) return 'paiement';
  if(/factur|rechnung/.test(n)) return 'facture';
  if(/offre|devis|offerte/.test(n)) return 'offre';
  if(/oibt|niv|contr[ôo]le/.test(n)) return 'oibt';
  return '';
}
function typeParTexte(t){
  const R=[
    ['rasi', /rapport de s[ée]curit[ée]|\bRaSi\b|Sicherheitsnachweis/i],
    ['protocole', /protocole d.essai|proc[èe]s[\s\-]verbal|premi[èe]re v[ée]rification/i],
    ['paiement', /avis de d[ée]bit|ordre de paiement|confirmation de paiement|justificatif de paiement|quittance|e-?banking/i],
    ['facture', /\bfacture\b/i],
    ['offre', /\boffre\b|\bdevis\b/i],
    ['oibt', /rapport de contr[ôo]le|\bOIBT\b|contr[ôo]le p[ée]riodique/i]
  ];
  for(const [k,re] of R) if(re.test(t)) return k;
  return '';
}
async function reconnaitre(file, buf){
  let L=[]; try{ L=await pdfLignes(buf); }catch(e){}
  const tete=L.slice(0,25).join(' ');
  return typeParTexte(tete) || typeParNom(file.name) || typeParTexte(L.join(' '));
}
function bulkMsg(){ return $('#ecaBulkMsg'); }
function bulkLigne(html, cls){ const b=bulkMsg(); if(!b) return null; const d=el('div','eca-bl '+(cls||'')); d.innerHTML=html; b.appendChild(d); return d; }
async function placer(k, file, buf){
  F.pdfs[k]={name:file.name, buf}; renderDocs(); etatDoc(k,'Lecture…'); dbSave();
  await analyser(k);
}
function demanderType(file, buf, note){
  const d=bulkLigne(`<span class="eca-bl-q">${note?esc(note)+' ':''}<b>${esc(file.name)}</b> : c'est quoi&nbsp;?</span><span class="eca-bl-ch"></span>`, 'ask');
  if(!d) return;
  const ch=d.querySelector('.eca-bl-ch');
  Object.keys(DOC_NOMS).forEach(k=>{
    const b=el('button','eca-bl-b'); b.type='button'; b.textContent=DOC_NOMS[k]+(F.pdfs[k]?' ↺':'');
    b.onclick=async()=>{ d.className='eca-bl ok'; d.innerHTML='✓ <b>'+esc(file.name)+'</b> → '+esc(DOC_NOMS[k]); await placer(k,file,buf); };
    ch.appendChild(b);
  });
  const x=el('button','eca-bl-b ign'); x.type='button'; x.textContent='Ignorer'; x.onclick=()=>d.remove(); ch.appendChild(x);
}
async function chargerPlusieurs(files){
  files=[...files].filter(f=>/pdf$/i.test(f.type)||/\.pdf$/i.test(f.name));
  if(!files.length){ alert('Choisis un ou plusieurs fichiers PDF.'); return; }
  const b=bulkMsg(); if(b) b.innerHTML='';
  const pris=new Set();
  for(const f of files){
    const ligne=bulkLigne('⏳ <b>'+esc(f.name)+'</b> : lecture…');
    const buf=new Uint8Array(await f.arrayBuffer());
    const k=await reconnaitre(f, buf);
    if(ligne) ligne.remove();
    if(!k){ demanderType(f, buf, 'Pas reconnu.'); continue; }
    if(pris.has(k)){ demanderType(f, buf, 'Deux documents ressemblent à : '+DOC_NOMS[k]+'.'); continue; }
    pris.add(k);
    bulkLigne('✓ <b>'+esc(f.name)+'</b> → '+esc(DOC_NOMS[k]), 'ok');
    await placer(k, f, buf);
  }
  maj(); save();
}

/* ======================================================================
   TABLEAU DE BORD : progression + ce qui manque (un appui → le bon champ)
   ====================================================================== */
function aFaire(d){
  const doc=k=>({ok:!!F.pdfs[k], t:DOC_NOMS[k], go:'[data-eca-doc="'+k+'"]'});
  return [
    doc('offre'), doc('facture'), doc('paiement'), doc('protocole'),
    {ok:F.photos.avant.length>0, t:'Photos avant', go:'[data-eca-cambtn="avant"]'},
    {ok:F.photos.apres.length>0, t:'Photos après', go:'[data-eca-cambtn="apres"]'},
    {ok:!!d.objAdr, t:'Adresse de l\'objet', go:'#ecaObjAdr'},
    {ok:!!(d.noEca||d.police), t:'N° ECA / police', go:'#ecaPolice'},
    {ok:!!(d.sch3||d.textile||d.plastique), t:'Constat avant travaux', go:'.eca-constat'},
    {ok:!!d.fin, t:'Fin des travaux', go:'#ecaFin'},
    {ok:!!d.reqNom, t:'Demandeur', go:'#ecaReqNom'}
  ];
}
function allerA(sel){
  const t=document.querySelector('#tabEca '+sel) || document.querySelector(sel); if(!t) return;
  const card=t.closest('section.card'); if(card) card.classList.remove('collapsed');
  const det=t.closest('details'); if(det) det.open=true;
  setTimeout(()=>{
    const off=(typeof chapOffset==='function'?chapOffset():70)+16;
    window.scrollTo({top:t.getBoundingClientRect().top+window.scrollY-off, behavior:'smooth'});
    const cible=t.closest('.eca-doc,.eca-constat,.eca-ph-btns')||t;
    cible.classList.remove('eca-flash'); void cible.offsetWidth; cible.classList.add('eca-flash');
    if(/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) setTimeout(()=>t.focus({preventScroll:true}),350);
  },60);
}
function renderProg(d){
  const box=$('#ecaProg'); if(!box) return;
  const L=aFaire(d), n=L.filter(x=>x.ok).length, pc=Math.round(n/L.length*100), manque=L.filter(x=>!x.ok);
  const lim=d.fin ? 'Envoi à l\'ECA au plus tard le <b>'+dCH(addMonths(d.fin,6))+'</b>' : 'Saisis la fin des travaux pour connaître le délai d\'envoi';
  box.innerHTML=
    `<div class="eca-prog-h"><span class="eca-prog-n"><b>${pc}%</b> du dossier prêt</span><span class="eca-prog-c">${n} / ${L.length}</span></div>`
    +`<div class="eca-prog-bar"><i style="width:${pc}%"></i></div>`
    +`<div class="eca-prog-lim">${lim}</div>`
    +(manque.length
      ? `<div class="eca-prog-t">Il manque — touche pour y aller :</div><div class="eca-todo">`+manque.map(x=>`<button type="button" data-go='${x.go}'>${esc(x.t)}</button>`).join('')+'</div>'
      : `<div class="eca-prog-ok">✓ Tout est prêt : génère le rapport, imprime-le et signe-le.</div>`);
  box.classList.toggle('done', !manque.length);
  box.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>allerA(b.dataset.go));
}
/* ouvre les « Plus de détails » qui contiennent déjà une valeur */
function ouvrirDetailsRemplis(){
  document.querySelectorAll('#tabEca details.eca-more').forEach(det=>{
    if(det.open) return;
    if([...det.querySelectorAll('input,select,textarea')].some(e=>e.value && e.value.trim() && !(e.id==='ecaAutor'||e.id==='ecaResp'))) det.open=true;
  });
}
/* ======================================================================
   COLLECTE + CONTRÔLE DU DOSSIER (complétude — pas d'avis d'éligibilité)
   ====================================================================== */
function collect(){
  const d={}; SIMPLE.forEach(k=>d[k]=val(k)); CHECKS.forEach(k=>d[k]=val(k));
  d.par=currentUser?currentUser.name:''; d.ini=currentUser?currentUser.ini:'';
  d.date=todayISO();
  return d;
}
/* Pièces du dossier : 'ok' = jointe / 'na' = à fournir à part ; k = clé du PDF annexé */
function piecesDossier(d){
  const ref=(no,dt)=>[no&&('n° '+no), dt&&('du '+dCH(dt))].filter(Boolean).join(' ');
  const pdf=(k, t, sinon)=>({t, k, s:F.pdfs[k]?'ok':'na', par:F.pdfs[k]?'Annexe':sinon});
  return [
    {t:'Déclaration de conformité de l\'entreprise (signée SEVJ + propriétaire)', s:d.dcJoindre?'ok':'na', par:d.dcJoindre?'Ce dossier, après le rapport':'SEVJ + propriétaire'},
    {t:'Plans et photos avant travaux', s: F.photos.avant.length?'ok':'na', par:'Ce rapport, § 2'},
    pdf('oibt', 'Dernier rapport de contrôle OIBT'+(d.oibtNo||d.oibtDate?' ('+ref(d.oibtNo,d.oibtDate)+')':''), 'Propriétaire'),
    pdf('protocole', 'Protocole d\'essai et de mesure (première vérification)', 'SEVJ'),
    pdf('rasi', 'Rapport de sécurité final'+(d.rasiNo||d.rasiDate?' ('+ref(d.rasiNo,d.rasiDate)+')':''), 'Organe de contrôle'),
    pdf('offre', 'Offre'+(d.offNo||d.offDate?' ('+ref(d.offNo,d.offDate)+')':''), 'SEVJ'),
    pdf('facture', 'Facture finale détaillée'+(d.facNo||d.facDate?' ('+ref(d.facNo,d.facDate)+')':''), 'SEVJ'),
    pdf('paiement', 'Justificatif de paiement', 'SEVJ'),
    {t:'Rapport technique SEVJ (le présent document)', s:'ok', par:'SEVJ'}
  ];
}
/* Points d'attention pour le technicien (affichés dans l'app, PAS dans le rapport) */
function alertes(d){
  const A=[];
  if(!d.noEca && !d.police) A.push('N° ECA du bâtiment / n° de police ECA manquant (obligatoire sur le formulaire).');
  if(d.facDate && (d.facDate<ECA_DEBUT || d.facDate>ECA_FIN)) A.push('Facture du '+dCH(d.facDate)+' : hors de la période du programme (01.06.2026 – 31.05.2029).');
  if(d.fin){ const lim=addMonths(d.fin,6); if(todayISO()>lim) A.push('Délai de 6 mois dépassé depuis la fin des travaux ('+dCH(lim)+').'); }
  if(!d.sch3 && !d.textile && !d.plastique) A.push('Aucun constat coché (schéma III / textile / plastique) dans la situation avant travaux.');
  if(!F.photos.apres.length) A.push('Aucune photo après travaux.');
  return A;
}

/* ---- Récapitulatif en direct ---- */
let _majT=null;
function majLater(){ clearTimeout(_majT); _majT=setTimeout(maj,200); }
function maj(){
  const d=collect();
  const box=$('#ecaRecap'); if(box){
    const P=piecesDossier(d), n=P.filter(p=>p.s==='ok').length, A=alertes(d);
    box.innerHTML=
      `<div class="eca-big"><span>Dossier</span><b>${n} / ${P.length} pièces</b>`
      +`<small>${d.fin ? 'Envoi à l\'ECA au plus tard le '+dCH(addMonths(d.fin,6)) : 'Saisis la fin des travaux pour connaître le délai d\'envoi'}</small></div>`
      +(A.length ? '<div class="att" style="margin-top:8px">'+A.map(a=>'⚠️ '+esc(a)).join('<br>')+'</div>' : '')
      +'<ul class="eca-chk">'+P.map(x=>`<li class="${x.s}">${x.s==='ok'?'✅':'⏳'} ${esc(x.t)}<small>${esc(x.par)}</small></li>`).join('')+'</ul>';
  }
  const dl=$('#ecaDelai'); if(dl) dl.textContent = d.fin ? 'Envoi à l\'ECA au plus tard le '+dCH(addMonths(d.fin,6))+'.' : '';
  const card0=document.querySelector('.card[data-reqeca="docs"]'); if(card0) card0.classList.toggle('ok', !!(F.pdfs.facture && F.pdfs.offre));
  const card=document.querySelector('.card[data-reqeca="objet"]'); if(card) card.classList.toggle('ok', !!(d.objAdr && (d.noEca||d.police)));
  const b=$('#ecaGenBtn'); if(b) b.disabled=!(currentUser && (d.objAdr||d.reqNom));
  const pn=$('#ecaParName'); if(pn) pn.textContent=currentUser?currentUser.name:'— non connecté —';
  renderProg(d); ouvrirDetailsRemplis(); dcPlaceholders(d);
}

/* ======================================================================
   SAUVEGARDE (localStorage + IndexedDB) / .SEVJ
   ====================================================================== */
let _saveT=null;
function save(){ clearTimeout(_saveT); _saveT=setTimeout(()=>{
  try{ const d=collect(); delete d.par; delete d.ini; delete d.date; localStorage.setItem(ECA_DRAFT, JSON.stringify(d)); }
  catch(e){ if(window.warnQuota) warnQuota(); }
},400); }
function apply(d){
  if(!d) return;
  SIMPLE.forEach(k=>{ if(d[k]!=null) setv(k,d[k]); });
  CHECKS.forEach(k=>{ if(k in d) setv(k,d[k]); });
}
function db(){ return new Promise((res,rej)=>{ const r=indexedDB.open(ECA_DB,1);
  r.onupgradeneeded=()=>r.result.createObjectStore(ECA_STORE); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
async function dbSave(){
  try{ const b=await db(); const tx=b.transaction(ECA_STORE,'readwrite');
    tx.objectStore(ECA_STORE).put({photos:F.photos, pdfs:F.pdfs}, 'fichiers');
  }catch(e){}
}
let _dbT=null; function dbSaveLater(){ clearTimeout(_dbT); _dbT=setTimeout(dbSave,600); }
async function dbLoad(){
  try{ const b=await db(); const v=await new Promise(res=>{ const r=b.transaction(ECA_STORE).objectStore(ECA_STORE).get('fichiers');
      r.onsuccess=()=>res(r.result); r.onerror=()=>res(null); });
    if(v){ F.photos=v.photos||{avant:[],apres:[]}; F.pdfs=v.pdfs||{}; }
  }catch(e){}
  renderPhotos('avant'); renderPhotos('apres'); renderDocs(); maj();
}
function exportBackup(){
  const d=collect(); delete d.par; delete d.ini;
  const pdfs={}; Object.keys(F.pdfs).forEach(k=>pdfs[k]={name:F.pdfs[k].name, b64:b64FromBuf(F.pdfs[k].buf)});
  const name=('ECA_'+(d.ref||d.objAdr||'dossier')).replace(/[^\wÀ-ſ.-]+/g,'_')+'.sevj';
  downloadBlob(new Blob([JSON.stringify({app:'sevj-eca', v:2, eca:d, photos:F.photos, pdfs})],{type:'application/json'}), name);
  if(window.markBackup) markBackup();
}
function importBackup(file){
  const r=new FileReader();
  r.onload=()=>{
    let o; try{ o=JSON.parse(r.result); }catch(e){ alert('Fichier illisible.'); return; }
    if(!o || o.app!=='sevj-eca'){ alert("Ce fichier n'est pas une sauvegarde de dossier ECA SEVJ."); return; }
    if(!confirm('Remplacer le dossier ECA en cours par cette sauvegarde ?')) return;
    apply(o.eca); F.photos=o.photos||{avant:[],apres:[]}; F.pdfs={};
    Object.keys(o.pdfs||{}).forEach(k=>F.pdfs[k]={name:o.pdfs[k].name, buf:bufFromB64(o.pdfs[k].b64)});
    renderPhotos('avant'); renderPhotos('apres'); renderDocs(); dbSave(); save(); maj();
    alert('Dossier ECA restauré ✓');
  };
  r.readAsText(file);
}
function reset(){
  if(!confirm('Effacer le dossier ECA en cours (champs, photos et PDF chargés) ?')) return;
  SIMPLE.forEach(k=>setv(k,'')); CHECKS.forEach(k=>setv(k,false)); setv('annexes',true); setv('dcJoindre',true);
  setv('autor',SEVJ_AUTORISATION); setv('resp',SEVJ_RESP_TECH);
  F.photos={avant:[],apres:[]}; F.pdfs={};
  document.querySelectorAll('.eca-auto').forEach(e=>e.classList.remove('eca-auto'));
  Object.keys(DOCS).forEach(k=>etatDoc(k,''));
  signLock();
  try{ localStorage.removeItem(ECA_DRAFT); }catch(e){}
  renderPhotos('avant'); renderPhotos('apres'); renderDocs(); dbSave(); maj();
}

/* ======================================================================
   EXPORT PDF — rapport technique SEVJ + annexes
   ====================================================================== */
const C = { navy:[31,59,91], navy2:[62,97,136], vert:[121,175,162], orange:[224,162,92], bg:[234,240,246],
  sec:[242,246,251], line:[201,212,224], ink:[43,43,43], mut:[110,110,110], ok:[28,124,63], na:[181,101,29] };
const S = s => (window.pdfSafe ? pdfSafe(s) : String(s||'')).replace(/≥/g,'>=').replace(/≤/g,'<=').replace(/Ω/g,'Ohm').replace(/[Δ∆]/g,'delta ').replace(/[µμ]/g,'u');

function imgDims(data){ return new Promise(res=>{ const i=new Image(); i.onload=()=>res({w:i.naturalWidth,h:i.naturalHeight}); i.onerror=()=>res({w:4,h:3}); i.src=data; }); }

async function buildPdf(d){
  const { jsPDF } = window.jspdf;
  const doc=new jsPDF({unit:'mm', format:'a4', compress:true});
  const W=210, H=297, M=16, CW=W-2*M;
  const R=(typeof REGIE!=='undefined'?REGIE:{}), RR=(typeof REGIE_RATIO!=='undefined'?REGIE_RATIO:{logo:381/520, band:95/1200, deco:319/360});
  const bandH = CW*RR.band, BOTTOM = H-14-bandH-4;
  const titreDoc='Rapport technique - Sécurisation électrique';
  const annexes = d.annexes ? Object.keys(DOCS).filter(k=>F.pdfs[k]) : [];
  const noAnnexe = k => { const i=annexes.indexOf(k); return i<0 ? '' : 'Annexe '+(i+1); };
  const sanit = sd=>{ if(sd.cell) sd.cell.text=sd.cell.text.map(S); };
  const tblBase = { theme:'grid', margin:{left:M, right:M, top:30, bottom:H-BOTTOM},
    styles:{font:'helvetica', fontSize:9, cellPadding:{top:1.6,bottom:1.6,left:2.2,right:2.2}, lineColor:C.line, lineWidth:0.15, textColor:C.ink, valign:'middle', overflow:'linebreak'},
    headStyles:{fillColor:C.navy, textColor:[255,255,255], fontStyle:'bold'},
    didParseCell:sanit };
  const kv = (rows, lw) => Object.assign({}, tblBase, { body:rows.map(r=>[r[0], r[1]||'-']),
    columnStyles:{0:{cellWidth:lw||58, fillColor:C.bg, textColor:C.navy, fontStyle:'bold'}, 1:{cellWidth:CW-(lw||58)}} });
  const joint = (k, sinon) => F.pdfs[k] ? (d.annexes ? 'Joint - '+noAnnexe(k) : 'Joint au dossier') : (sinon||'À joindre au dossier');
  const refDoc = (no, dt, k) => [no&&('n° '+no), dt&&('du '+dCH(dt)), F.pdfs[k]&&d.annexes&&('('+noAnnexe(k)+')')].filter(Boolean).join(' ');
  let y=0;

  /* ---------- PAGE DE GARDE ---------- */
  try{ if(R.deco) doc.addImage(R.deco,'JPEG', W-58, 0, 58, 58*RR.deco); }catch(e){}
  try{ if(R.logo) doc.addImage(R.logo,'JPEG', M, 16, 40, 40*RR.logo); }catch(e){}
  y=92;
  doc.setFont('helvetica','bold'); doc.setFontSize(10); doc.setTextColor(...C.vert);
  doc.text('RAPPORT TECHNIQUE', M, y, {charSpace:1.2});
  y+=12; doc.setFontSize(28); doc.setTextColor(...C.navy); doc.text(S('Sécurisation électrique'), M, y);
  y+=8; doc.setFont('helvetica','normal'); doc.setFontSize(11.5); doc.setTextColor(...C.mut);
  doc.text(S('Demande de participation financière exceptionnelle ECA - prévention incendie'), M, y);
  y+=5; doc.setDrawColor(...C.orange); doc.setLineWidth(1.2); doc.line(M, y, M+28, y);
  y+=10;
  doc.autoTable(Object.assign(kv([
    ['Objet', d.objet || 'Assainissement du schéma III / remplacement des conducteurs'],
    ['Adresse de l\'objet', [d.objAdr, d.objNpa].filter(Boolean).join(', ')],
    ['Propriétaire / requérant', d.reqNom],
    ['N° de bâtiment ECA', d.noEca],
    ['N° de police ECA', d.police],
    ['Référence SEVJ', d.ref],
    ['Période des travaux', [d.debut&&('du '+dCH(d.debut)), d.fin&&('au '+dCH(d.fin))].filter(Boolean).join(' ')],
  ], 52), {startY:y, styles:Object.assign({}, tblBase.styles, {fontSize:10, cellPadding:2.4})}));
  y=doc.lastAutoTable.finalY+12;

  if(annexes.length){
    doc.setFont('helvetica','bold'); doc.setFontSize(10); doc.setTextColor(...C.navy);
    doc.text(S('Annexes'), M, y); y+=2;
    doc.autoTable(Object.assign({}, tblBase, { startY:y+2, styles:Object.assign({}, tblBase.styles, {fontSize:9.2}),
      body: annexes.map((k,i)=>[{content:String(i+1), styles:{halign:'center', fontStyle:'bold', textColor:[255,255,255], fillColor:C.navy2}}, DOCS[k].annexe]),
      columnStyles:{0:{cellWidth:10}, 1:{cellWidth:CW-10}} }));
  }

  doc.setFont('helvetica','normal'); doc.setFontSize(9); doc.setTextColor(...C.mut);
  doc.text(S('Établi par '+(d.par||'-')+'  ·  L\'Orient, le '+dCH(d.date)), M, BOTTOM-2);

  /* ---------- PAGES SUIVANTES ---------- */
  const titre=(n,t)=>{
    if(y>BOTTOM-28){ doc.addPage(); y=32; }
    doc.setFillColor(...C.navy); doc.rect(M, y, CW, 8.5, 'F');
    doc.setFillColor(...C.orange); doc.rect(M, y, 2, 8.5, 'F');
    doc.setTextColor(255,255,255); doc.setFont('helvetica','bold'); doc.setFontSize(11);
    doc.text(S(n+'   '+t), M+5.5, y+5.9); y+=13;
  };
  const sous=t=>{ if(y>BOTTOM-20){ doc.addPage(); y=32; }
    doc.setFont('helvetica','bold'); doc.setFontSize(10); doc.setTextColor(...C.navy2); doc.text(S(t), M, y); y+=3; };
  const para=(t,opt)=>{ if(!t) return; opt=opt||{};
    doc.setFont('helvetica', opt.i?'italic':'normal'); doc.setFontSize(opt.sz||9.3); doc.setTextColor(...(opt.col||C.ink));
    const lines=doc.splitTextToSize(S(t), CW);
    lines.forEach(l=>{ if(y>BOTTOM-4){ doc.addPage(); y=32; } doc.text(l, M, y); y+=(opt.sz||9.3)*0.43; });
    y+=2.5; };
  const table=o=>{ doc.autoTable(Object.assign({startY:y}, o)); y=doc.lastAutoTable.finalY+6; };
  const photos=async (list, prefix)=>{
    if(!list.length){ para('Aucune photo jointe.', {i:true, col:C.mut, sz:8.5}); return; }
    const gap=6, pw=(CW-gap)/2;
    for(let i=0;i<list.length;i+=2){
      const pair=list.slice(i,i+2); const dims=await Promise.all(pair.map(p=>imgDims(p.data)));
      let ph=Math.min(70, Math.max(...dims.map(dm=>pw*dm.h/dm.w)));
      if(y+ph+8>BOTTOM){ doc.addPage(); y=32; }
      pair.forEach((p,j)=>{
        const dm=dims[j], x0=M+j*(pw+gap);
        let w=pw, h=pw*dm.h/dm.w; if(h>ph){ h=ph; w=ph*dm.w/dm.h; }
        doc.setFillColor(...C.sec); doc.rect(x0, y, pw, ph, 'F');
        try{ doc.addImage(p.data,'JPEG', x0+(pw-w)/2, y+(ph-h)/2, w, h, undefined, 'FAST'); }catch(e){}
        doc.setFont('helvetica','bold'); doc.setFontSize(7.8); doc.setTextColor(...C.navy);
        doc.text(S(prefix+(i+j+1)), x0, y+ph+4);
        if(p.leg){ doc.setFont('helvetica','normal'); doc.setTextColor(...C.ink);
          doc.text(doc.splitTextToSize(S(p.leg), pw-14)[0], x0+13, y+ph+4); }
      });
      y+=ph+9;
    }
  };

  doc.addPage(); y=32;
  titre('1','Données administratives');
  sous('1.1  Objet concerné');
  table(kv([
    ['Adresse', [d.objAdr, d.objNpa].filter(Boolean).join(', ')],
    ['N° de parcelle', d.parcelle], ['N° ECA du bâtiment', d.noEca], ['N° de police ECA', d.police],
    ['Affectation', d.affect], ['Logements / tableaux concernés', d.nbLog]]));
  sous('1.2  Demandeur');
  table(kv([
    ['Nom / entité', d.reqNom], ['Adresse', [d.reqAdr, d.reqNpa].filter(Boolean).join(', ')],
    ['Téléphone / e-mail', [d.reqTel, d.reqMail].filter(Boolean).join('  ·  ')],
    ['Statut', d.statut], ['Commune : récupération TVA', d.tva]]));
  sous('1.3  Entreprise ayant réalisé les travaux');
  table(kv([
    ['Entreprise', 'Société Énergétique de la Vallée de Joux SA - Rue du Pont-Neuf 24, 1341 L\'Orient'],
    ['N° d\'autorisation d\'installer ESTI', d.autor],
    ['Responsable technique', d.resp], ['Chef de projet', (d.par||'')+'  ·  021 845 13 13'],
    ['Référence', d.ref],
    ['Offre', refDoc(d.offNo, d.offDate, 'offre')],
    ['Facture finale', refDoc(d.facNo, d.facDate, 'facture')]]));

  titre('2','Situation avant travaux');
  const mentions=[d.sch3&&'Schéma III (neutre faisant office de conducteur de protection)', d.textile&&'Conducteurs à isolation textile / coton', d.plastique&&'Conducteurs à isolation plastique ancienne'].filter(Boolean);
  table(kv([
    ['Année de l\'installation', d.annee],
    ['Constat', mentions.join('\n')||'-']]));
  if(d.descAvant){ sous('Description'); y+=2; para(d.descAvant); }
  sous('2.2  Dernier rapport de contrôle OIBT');
  table(kv([
    ['Date du contrôle', dCH(d.oibtDate)], ['N° du rapport', d.oibtNo], ['Organe de contrôle', d.oibtOrgane],
    ['Défauts relevés (extrait)', d.oibtDefauts], ['Document', joint('oibt')]]));
  sous('2.3  Photos avant travaux'); y+=3;
  await photos(F.photos.avant, 'Avant ');

  titre('3','Travaux réalisés - photos après travaux');
  await photos(F.photos.apres, 'Après ');

  titre('4','Vérification et contrôle final');
  sous('4.1  Première vérification par SEVJ (OIBT art. 24)'); y+=3;
  table(kv([['Protocole d\'essai et de mesure', joint('protocole')], ['Date de la vérification', dCH(d.protoDate)]]));
  sous('4.2  Contrôle final par l\'organe de contrôle'); y+=3;
  table(kv([['Organe de contrôle / contrôleur', d.ctrl], ['Rapport de sécurité (RaSi) n°', d.rasiNo], ['Date du contrôle final', dCH(d.rasiDate)],
            ['Document', joint('rasi', 'À fournir par l\'organe de contrôle')]]));
  if(d.remarque){ sous('Remarques'); y+=2; para(d.remarque); }

  titre('5','Attestation');
  para('Les travaux décrits dans le présent rapport ont supprimé le schéma de mise au neutre III et/ou remplacé les conducteurs à isolation textile ou plastique de l\'installation désignée au § 1.1. L\'installation a été assainie et mise en conformité selon les règles de la technique (NIBT) ; elle a fait l\'objet d\'une première vérification par SEVJ, puis d\'un contrôle final par un organe de contrôle, attesté par le rapport de sécurité.');
  if(y>BOTTOM-42){ doc.addPage(); y=32; }
  { const cw=(CW-10)/2, sh=24, sig=SIGNATAIRE ? sigData('eca') : null;
    const rt=respTech(), signNom=SIGNATAIRE ? SIGNATAIRE.name : (d.resp || (rt?nomPropre(rt.name):''));
    const bloc=(x,lbl,nom,img,date)=>{
      doc.setFont('helvetica','bold'); doc.setFontSize(9); doc.setTextColor(...C.navy); doc.text(S(lbl), x, y);
      doc.setFont('helvetica','normal'); doc.setFontSize(8.5); doc.setTextColor(...C.mut);
      doc.text(S(nom||''), x, y+4.5);
      if(img){ try{ doc.addImage(img,'PNG', x, y+6, cw*0.8, sh); }catch(e){} }
      doc.setDrawColor(...C.ink); doc.setLineWidth(0.2); doc.line(x, y+7+sh, x+cw, y+7+sh);
      doc.text(S(date), x, y+11.5+sh);
    };
    bloc(M, 'Pour SEVJ - responsable technique', signNom, sig, sig ? 'L\'Orient, le '+dCH(d.date) : 'Lieu et date :');
    bloc(M+cw+10, 'Le requérant', d.reqNom, null, 'Lieu et date :');
    y+=sh+18;
  }

  if(y>BOTTOM-100){ doc.addPage(); y=32; }   // le tableau des pièces reste d'un seul tenant
  titre('6','Pièces du dossier ECA');
  para('Envoi par e-mail à '+ECA_MAIL+(d.fin?', au plus tard le '+dCH(addMonths(d.fin,6))+' (6 mois après la fin des travaux).':', au plus tard 6 mois après la fin des travaux.')+' Un dossier incomplet, non daté ou non signé est renvoyé.', {sz:9});
  { const P=piecesDossier(d).map(p=> p.par!=='Annexe' ? p : Object.assign({}, p, {par: d.annexes ? noAnnexe(p.k) : 'Joint au dossier'}));
    table(Object.assign({}, tblBase, { head:[['','Pièce','Fourni par']],
      body:P.map(p=>[{content:'', _case:1}, p.t, p.par]),
      columnStyles:{0:{cellWidth:9}, 1:{cellWidth:CW-9-42}, 2:{cellWidth:42}},
      /* case vide, à cocher au stylo après impression */
      didDrawCell:sd=>{ if(sd.section==='body' && sd.column.index===0 && sd.cell.raw && sd.cell.raw._case){
        const k=3.4; doc.setDrawColor(...C.navy); doc.setLineWidth(0.3);
        doc.rect(sd.cell.x+(sd.cell.width-k)/2, sd.cell.y+(sd.cell.height-k)/2, k, k); } } }));
  }

  /* ---------- en-têtes / pieds sur toutes les pages ---------- */
  const n=doc.getNumberOfPages();
  for(let i=1;i<=n;i++){
    doc.setPage(i);
    if(i>1){
      try{ if(R.logo) doc.addImage(R.logo,'JPEG', W-M-22, 9, 22, 22*RR.logo); }catch(e){}
      doc.setFont('helvetica','bold'); doc.setFontSize(9); doc.setTextColor(...C.navy);
      doc.text(S(titreDoc), M, 15);
      doc.setFont('helvetica','normal'); doc.setFontSize(8.3); doc.setTextColor(...C.mut);
      doc.text(S([d.ref, [d.objAdr,d.objNpa].filter(Boolean).join(', ')].filter(Boolean).join('  ·  ')), M, 19.5);
      doc.setDrawColor(...C.vert); doc.setLineWidth(0.5); doc.line(M, 24, W-M, 24);
    }
    if(R.band){ try{ doc.addImage(R.band,'JPEG', M, H-12-bandH, CW, bandH); }catch(e){} }
    doc.setFont('helvetica','normal'); doc.setFontSize(7.5); doc.setTextColor(150,150,150);
    doc.text(i+' / '+n, W-M, H-6, {align:'right'});
  }

  let bytes=new Uint8Array(doc.output('arraybuffer'));
  if(d.dcJoindre){ try{ bytes=await insererDeclaration(bytes, d); }catch(e){ console.error(e); alert('Déclaration de conformité non ajoutée : '+e.message); } }
  if(annexes.length) bytes=await joindreAnnexes(bytes, annexes);
  return bytes;
}


/* ======================================================================
   DÉCLARATION DE CONFORMITÉ — formulaire officiel ECA rempli (pdf-lib)
   ====================================================================== */
function dcAuto(d){
  const quoi=[];
  if(d.sch3) quoi.push('suppression du schéma de mise au neutre III');
  if(d.textile && d.plastique) quoi.push('remplacement des conducteurs à isolation textile et plastique ancienne');
  else if(d.textile) quoi.push('remplacement des conducteurs à isolation textile');
  else if(d.plastique) quoi.push('remplacement des conducteurs à isolation plastique ancienne');
  const lieu=[d.objet, [d.objAdr,d.objNpa].filter(Boolean).join(', ')].filter(Boolean).join(' - ');
  const per=(d.debut||d.fin) ? 'Travaux réalisés'+(d.debut?' du '+dCH(d.debut):'')+(d.fin?' au '+dCH(d.fin):'')+'. ' : '';
  const desc=('Sécurisation électrique'+(quoi.length?' : '+quoi.join(' et '):'')+(lieu?' ('+lieu+')':'')+'. '
    +per+'Première vérification par SEVJ (protocole d\'essai et de mesure) et contrôle final par un organe de contrôle (rapport de sécurité).').trim();
  const prop=[[d.reqNom, d.statut?'('+d.statut.toLowerCase()+')':''].filter(Boolean).join(' '), d.reqAdr, d.reqNpa].filter(Boolean).join('\n');
  return { ent:DC_ENT, desc, objet:d.affect||'', proprio:prop };
}
function dcVal(d){
  const a=dcAuto(d);
  return { ent:d.dcEnt||a.ent, desc:d.dcDesc||a.desc, objet:d.dcObjet||a.objet, proprio:d.dcProprio||a.proprio,
           parcelle:d.parcelle||'', bat:[d.noEca&&('Bât. ECA '+d.noEca), d.police&&('Police '+d.police)].filter(Boolean).join(' / ') };
}
function dcPlaceholders(d){
  const a=dcAuto(d);
  [['dcEnt',a.ent],['dcDesc',a.desc],['dcObjet',a.objet||'ex. : habitation'],['dcProprio',a.proprio||'Nom, adresse, NPA localité']]
    .forEach(([k,v])=>{ const e=q(k); if(e && e.placeholder!==v) e.placeholder=v; });
}
const dcTxt = s => String(s||'').replace(/[—–]/g,'-').replace(/[’‘]/g,"'").replace(/[“”«»]/g,'"').replace(/\r/g,'').replace(/[^\n\x20-\x7EÀ-ÿ°]/g,'');
async function declarationPdf(d){
  const { PDFDocument, StandardFonts } = PDFLib;
  const r=await fetch('eca-declaration-conformite.pdf'); if(!r.ok) throw new Error('formulaire ECA introuvable');
  const src=await PDFDocument.load(await r.arrayBuffer());
  const form=src.getForm(), font=await src.embedFont(StandardFonts.Helvetica);
  const champs={}; form.getFields().forEach(f=>{ champs[f.getName().normalize('NFC')]=f; });
  const v=dcVal(d);
  const ecrire=(nom, txt, taille)=>{ const f=champs[nom.normalize('NFC')]; if(!f || !f.setText) return;
    f.setText(dcTxt(txt)); try{ f.setFontSize(taille); }catch(e){} };
  ecrire('Nom entreprise', v.ent, 10);
  ecrire('Description', v.desc, v.desc.length>380 ? 7.5 : v.desc.length>260 ? 8.5 : 9.5);
  ecrire('Objet-s concerné-s', v.objet, 10);
  ecrire('Nom proprétaire', v.proprio, 10);
  ecrire('N° de parcelle', v.parcelle, 10);
  ecrire('N° de bât', v.bat, 10);
  const cac=champs['CAC Sécurisation électrique'.normalize('NFC')]; if(cac && cac.check) cac.check();
  form.updateFieldAppearances(font);
  form.flatten();
  return src;
}
async function insererDeclaration(bytes, d){
  if(!window.PDFLib) return bytes;
  const { PDFDocument } = PDFLib;
  const out=await PDFDocument.load(bytes);
  const src=await declarationPdf(d);
  const pages=await out.copyPages(src, src.getPageIndices());
  pages.forEach(pg=>out.addPage(pg));
  return await out.save();
}

/* Annexes : les PDF d'origine, intacts, chacun tamponné « Annexe n — … » */
async function joindreAnnexes(bytes, ordre){
  if(!window.PDFLib) return bytes;
  const { PDFDocument, rgb, StandardFonts } = PDFLib;
  const out=await PDFDocument.load(bytes);
  const font=await out.embedFont(StandardFonts.HelveticaBold);
  let no=0;
  for(const k of ordre){
    no++;
    let src; try{ src=await PDFDocument.load(F.pdfs[k].buf, {ignoreEncryption:true}); }catch(e){ continue; }
    const pages=await out.copyPages(src, src.getPageIndices());
    pages.forEach((pg,i)=>{
      out.addPage(pg);
      const {width, height}=pg.getSize();
      const t=winSafe('Annexe '+no+' - '+DOCS[k].annexe+(pages.length>1?'  ('+(i+1)+'/'+pages.length+')':''));
      const tw=font.widthOfTextAtSize(t, 8)+10;
      pg.drawRectangle({x:width-tw-14, y:height-20, width:tw, height:13, color:rgb(31/255,59/255,91/255), opacity:0.92});
      pg.drawText(t, {x:width-tw-9, y:height-15.6, size:8, font, color:rgb(1,1,1)});
    });
  }
  return await out.save();
}
function winSafe(s){ return String(s).replace(/[—–]/g,'-').replace(/[’‘]/g,"'").replace(/[^\x20-\x7EÀ-ÿ°]/g,''); }

function fileName(d){
  const base=['ECA','Securisation', (d.ref||'').replace(/\s+/g,''), (d.objAdr||'').replace(/\s+/g,'')].filter(Boolean).join('_');
  return base.replace(/[^\wÀ-ſ.-]+/g,'_').replace(/_+/g,'_')+'.pdf';
}

async function generer(){
  if(!window.jspdf){ alert('Librairie PDF non chargée.'); return; }
  if(!currentUser){ alert('Connecte-toi d\'abord (le rapport est établi à ton nom).'); return; }
  const d=collect(); save();
  window._lastData=d; window._lastDoc='eca'; window._ecaBytes=null;
  $('#modeSwitch').hidden=true;
  $('#fiche').innerHTML='<p class="empty">Préparation du rapport…</p>';
  $('#outputOverlay').classList.add('on');
  try{
    const bytes=await buildPdf(d); window._ecaBytes=bytes;
    const pdf=await pdfjsLib.getDocument({data:bytes.slice(0)}).promise;
    const w=document.createElement('div');
    const info=document.createElement('p'); info.className='hint';
    info.textContent=pdf.numPages+' page(s)'+(d.annexes?' — rapport + annexes':'')+'. Utilise « 📤 PDF » ou « Télécharger ».';
    w.appendChild(info);
    for(let i=1;i<=Math.min(pdf.numPages, 14);i++){
      const pg=await pdf.getPage(i); const v0=pg.getViewport({scale:1});
      const vp=pg.getViewport({scale:Math.min(2, 1000/v0.width)});
      const cv=document.createElement('canvas'); cv.width=vp.width; cv.height=vp.height;
      const ctx=cv.getContext('2d'); ctx.fillStyle='#fff'; ctx.fillRect(0,0,cv.width,cv.height);
      await pg.render({canvasContext:ctx, viewport:vp}).promise;
      cv.style.cssText='max-width:100%;height:auto;display:block;margin:0 auto 14px;border:1px solid #ccc;box-shadow:0 2px 8px rgba(0,0,0,.08)';
      w.appendChild(cv);
    }
    $('#fiche').innerHTML=''; $('#fiche').appendChild(w);
  }catch(e){ $('#fiche').innerHTML='<p class="empty">Rapport indisponible : '+esc(e.message)+'</p>'; console.error(e); }
}
/* appelé par sharePDF / downloadPDF */
window.ecaBlob = async function(){
  const d=window._lastData||collect();
  const b=window._ecaBytes||await buildPdf(d);
  return { blob:new Blob([b],{type:'application/pdf'}), name:fileName(d), ref:d.ref||'' };
};
window.ecaMajUser = ()=>{ if(!currentUser) signLock(); maj(); };
window.ecaOuvre = ()=>{ const a=q('autor'); if(a && !a.value) a.value=SEVJ_AUTORISATION; const r=q('resp'); if(r && !r.value) r.value=SEVJ_RESP_TECH; maj(); };

/* ======================================================================
   INIT
   ====================================================================== */
function init(){
  if(!$('#tabEca')) return;
  let d=null; try{ d=JSON.parse(localStorage.getItem(ECA_DRAFT)||'null'); }catch(e){}
  if(d) apply(d); else { setv('annexes',true); setv('autor',SEVJ_AUTORISATION); setv('resp',SEVJ_RESP_TECH); }
  if(!d || d.dcJoindre===undefined) setv('dcJoindre',true);
  dbLoad();
  SIMPLE.concat(CHECKS).forEach(k=>{ const e=q(k); if(!e) return;
    const h=()=>{ e.classList.remove('eca-auto'); majLater(); save(); };
    e.addEventListener('input',h); e.addEventListener('change',h); });
  document.querySelectorAll('[data-eca-doc]').forEach(box=>{
    const k=box.dataset.ecaDoc, inp=box.querySelector('input[type=file]');
    box.querySelector('.eca-doc-btn').onclick=()=>inp.click();
    inp.addEventListener('change',e=>{ const f=e.target.files[0]; e.target.value=''; chargerDoc(k,f); });
    box.querySelector('.eca-doc-rm').onclick=()=>{ if(confirm('Retirer ce document ?')) retirerDoc(k); };
  });
  const pa=$('#ecaProtoApp'); if(pa) pa.onclick=protocoleDepuisApp;
  ['avant','apres'].forEach(cle=>{
    const inp=document.querySelector(`[data-eca-photo="${cle}"]`);
    document.querySelector(`[data-eca-photobtn="${cle}"]`).onclick=()=>inp.click();
    inp.addEventListener('change',e=>{ ajouterPhotos(cle, [...e.target.files]); e.target.value=''; });
    const cam=document.querySelector(`[data-eca-cam="${cle}"]`), cb=document.querySelector(`[data-eca-cambtn="${cle}"]`);
    if(cam && cb){ cb.onclick=()=>cam.click(); cam.addEventListener('change',e=>{ ajouterPhotos(cle, [...e.target.files]); e.target.value=''; }); }
  });
  const bk=$('#ecaBulk'), bb=$('#ecaBulkBtn'), dz=$('#ecaDrop');
  if(bk && bb){ bb.onclick=()=>bk.click(); bk.addEventListener('change',e=>{ const fs=[...e.target.files]; e.target.value=''; chargerPlusieurs(fs); }); }
  if(dz){
    ['dragenter','dragover'].forEach(ev=>dz.addEventListener(ev,e=>{ e.preventDefault(); dz.classList.add('over'); }));
    ['dragleave','drop'].forEach(ev=>dz.addEventListener(ev,()=>dz.classList.remove('over')));
    dz.addEventListener('drop',e=>{ e.preventDefault(); if(e.dataTransfer && e.dataTransfer.files.length) chargerPlusieurs(e.dataTransfer.files); });
  }
  $('#ecaGenBtn').onclick=generer;
  $('#ecaResetBtn').onclick=reset;
  $('#ecaBackupExport').onclick=exportBackup;
  $('#ecaBackupImportBtn').onclick=()=>$('#ecaBackupImport').click();
  $('#ecaBackupImport').addEventListener('change',e=>{ const f=e.target.files[0]; if(f) importBackup(f); e.target.value=''; });
  /* pad de signature + bouton Effacer : câblés par l'init générale (toutes les .sigpad) */
  $('#ecaSigBtn').onclick=signUnlock;
  $('#ecaSigPw').addEventListener('keydown',e=>{ if(e.key==='Enter'){ e.preventDefault(); signUnlock(); } });
  $('#ecaSigEye').onclick=()=>{ const i=$('#ecaSigPw'); if(i) i.type=i.type==='password'?'text':'password'; };
  renderSign();
  maj();
}
document.addEventListener('DOMContentLoaded', init);
})();
