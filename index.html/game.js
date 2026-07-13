/* =========================================================================
   BrowserQuest Reborn — single player simulated MMO-style browser game
   Pure vanilla JS + Canvas2D. No network calls, no external assets.
   All "other players" are local bots for atmosphere/simulated PvP.
   ========================================================================= */

// ---------- Canvas setup ----------
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const mini = document.getElementById('minimap');
const mctx = mini.getContext('2d');
const VIEW_W = canvas.width, VIEW_H = canvas.height;

const WORLD_W = 2600, WORLD_H = 1800;

// ---------- Utility ----------
const rand = (a,b) => Math.random()*(b-a)+a;
const randi = (a,b) => Math.floor(rand(a,b+1));
const dist = (x1,y1,x2,y2) => Math.hypot(x2-x1, y2-y1);
const clamp = (v,a,b) => Math.max(a, Math.min(b,v));
const choice = (arr) => arr[Math.floor(Math.random()*arr.length)];

function toast(msg, color) {
  const box = document.getElementById('toast-box');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  if (color) el.style.color = color;
  box.appendChild(el);
  setTimeout(()=> el.remove(), 1800);
}

// ---------- Audio: all synthesized with WebAudio, no external files ----------
const Sound = (() => {
  let actx = null;
  let muted = false;
  function ensure() { if (!actx) actx = new (window.AudioContext||window.webkitAudioContext)(); return actx; }
  function beep({freq=440, dur=0.12, type='sine', vol=0.18, slideTo=null, delay=0}) {
    if (muted) return;
    try {
      const ac = ensure();
      const t0 = ac.currentTime + delay;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0+dur);
      gain.gain.setValueAtTime(vol, t0);
      gain.gain.exponentialRampToValueAtTime(0.001, t0+dur);
      osc.connect(gain).connect(ac.destination);
      osc.start(t0); osc.stop(t0+dur+0.02);
    } catch(e){ /* audio not available, ignore */ }
  }
  return {
    hit: () => beep({freq:180, dur:0.08, type:'square', vol:0.15, slideTo:80}),
    crit: () => { beep({freq:260,dur:0.09,type:'square',vol:0.2}); beep({freq:500,dur:0.1,type:'square',vol:0.15,delay:0.05}); },
    coin: () => beep({freq:880, dur:0.09, type:'triangle', vol:0.16, slideTo:1400}),
    levelup: () => { [523,659,784,1046].forEach((f,i)=>beep({freq:f,dur:0.16,type:'triangle',vol:0.2,delay:i*0.08})); },
    skillCast: () => beep({freq:300,dur:0.15,type:'sawtooth',vol:0.14,slideTo:600}),
    heal: () => beep({freq:500,dur:0.2,type:'sine',vol:0.16,slideTo:900}),
    fireball: () => beep({freq:220,dur:0.18,type:'sawtooth',vol:0.17,slideTo:70}),
    death: () => beep({freq:300,dur:0.35,type:'sine',vol:0.18,slideTo:40}),
    buy: () => beep({freq:660,dur:0.1,type:'square',vol:0.15,slideTo:990}),
    questDone: () => { [660,880,1100].forEach((f,i)=>beep({freq:f,dur:0.14,type:'triangle',vol:0.18,delay:i*0.09})); },
    denied: () => beep({freq:150,dur:0.15,type:'square',vol:0.15}),
    dash: () => beep({freq:400,dur:0.1,type:'sine',vol:0.1,slideTo:800}),
    bossRoar: () => { beep({freq:90,dur:0.5,type:'sawtooth',vol:0.22,slideTo:50}); beep({freq:110,dur:0.4,type:'square',vol:0.15,delay:0.1}); },
    toggleMute: () => { muted = !muted; return muted; },
    isMuted: () => muted,
  };
})();

document.getElementById('btn-mute').addEventListener('click', (e) => {
  const m = Sound.toggleMute();
  e.currentTarget.textContent = m ? '🔇 ปิดเสียง' : '🔊 เสียง';
});

// ---------- World zones ----------
// Village: safe zone, no monsters. Plains/Forest: normal mobs. Boss Lair: boss only.
const ZONES = {
  village:  {x:0,y:0,w:600,h:500, color:'#2e4a2e', name:'หมู่บ้านเริ่มต้น'},
  village2: {x:20,y:1440,w:540,h:320, color:'#2e4a3e', name:'หมู่บ้านป่าลึก'},
  village3: {x:1300,y:1550,w:450,h:220, color:'#2e4a44', name:'หมู่บ้านหนองน้ำ'},
  village4: {x:950,y:40,w:450,h:220, color:'#4a4a2e', name:'หมู่บ้านทุ่งหญ้า'},
  village5: {x:40,y:650,w:480,h:220, color:'#2e4a35', name:'หมู่บ้านชายป่า'},
  village6: {x:650,y:950,w:420,h:200, color:'#2e453f', name:'หมู่บ้านริมหนอง'},
  village7: {x:650,y:600,w:420,h:220, color:'#4a4432', name:'หมู่บ้านทุ่งกว้าง'},
  plains:  {x:600,y:0,w:1200,h:900, color:'#3a5a2e', name:'ทุ่งหญ้า'},
  forest:  {x:0,y:500,w:600,h:1300, color:'#1f3a24', name:'ป่าลึก'},
  swamp:   {x:600,y:900,w:1200,h:900, color:'#3a4a2a', name:'หนองบึง'},
  bossLair:{x:1800,y:0,w:800,h:1800, color:'#2a1a1a', name:'รังบอส'},
};
const SAFE_ZONES = ['village','village2','village3','village4','village5','village6','village7'];
function isSafeZone(key){ return SAFE_ZONES.includes(key); }

// Decorative islands: purely visual props scattered around (trees/rocks/gem piles/flowers)
const decorations = [];
(function genDecor(){
  const kinds = ['tree','rock','gem','flower','mushroom','crystal'];
  for (let i=0;i<160;i++){
    decorations.push({
      x: rand(40, WORLD_W-40), y: rand(40, WORLD_H-40),
      kind: choice(kinds), scale: rand(0.7,1.4), seed: Math.random()*Math.PI*2
    });
  }
})();

function zoneAt(x,y){
  for (const key in ZONES){
    const z = ZONES[key];
    if (x>=z.x && x<=z.x+z.w && y>=z.y && y<=z.y+z.h) return key;
  }
  return 'plains';
}

// ---------- Items / Weapons / Armor ----------
const WEAPONS = [
  {id:'w_stick', name:'ไม้เท้าเก่า', dmg:3, price:0, icon:'🥢'},
  {id:'w_sword', name:'ดาบเหล็ก', dmg:8, price:40, icon:'🗡️'},
  {id:'w_axe', name:'ขวานรบ', dmg:13, price:110, icon:'🪓'},
  {id:'w_bow', name:'ธนูเอลฟ์', dmg:11, price:150, icon:'🏹'},
  {id:'w_mace', name:'กระบองอัสนีบาต', dmg:20, price:320, icon:'🔨'},
  {id:'w_dragon', name:'ดาบมังกรเพลิง', dmg:34, price:800, icon:'⚔️'},
];
const ARMORS = [
  {id:'a_cloth', name:'เสื้อผ้าธรรมดา', def:1, price:0, icon:'👕'},
  {id:'a_leather', name:'เกราะหนัง', def:4, price:50, icon:'🦺'},
  {id:'a_chain', name:'เกราะโซ่', def:9, price:160, icon:'🥋'},
  {id:'a_plate', name:'เกราะเหล็กเต็มตัว', def:16, price:380, icon:'🛡️'},
  {id:'a_dragon', name:'เกราะเกล็ดมังกร', def:26, price:850, icon:'🐉'},
];
const POTIONS = [
  {id:'p_small', name:'ยาเพิ่มพลัง (เล็ก)', heal:30, price:15, icon:'🧪'},
  {id:'p_big', name:'ยาเพิ่มพลัง (ใหญ่)', heal:80, price:40, icon:'⚗️'},
];
const TRINKETS = [
  {id:'t_shell', name:'เปลือกหอยประดับ', price:5, icon:'🐚'},
  {id:'t_gem', name:'พลอยหายาก', price:25, icon:'💎'},
  {id:'t_feather', name:'ขนนกฟีนิกซ์', price:60, icon:'🪶'},
];
// Hides/pelts skinned from monsters — pure sell fodder, no stat effect
const HIDES = [
  {id:'h_rat', name:'หนังหนูยักษ์', price:3, icon:'🟤'},
  {id:'h_slime', name:'เมือกสไลม์', price:4, icon:'🟢'},
  {id:'h_goblin', name:'หนังก็อบลิน', price:6, icon:'🟩'},
  {id:'h_skeleton', name:'เศษกระดูก', price:8, icon:'⚪'},
  {id:'h_archergob', name:'หนังก็อบลินธนู', price:7, icon:'🟨'},
  {id:'h_ogre', name:'หนังโอกร์หนา', price:20, icon:'🟫'},
  {id:'h_wraith', name:'เศษวิญญาณ', price:15, icon:'⚫'},
  {id:'h_dragon', name:'เกล็ดมังกรเพลิง (หายาก)', price:120, icon:'🔶'},
];
// Talismans (ใบยันต์/ใบโอม) — equippable accessory slot with a passive bonus, sold by the Talisman Monk
const TALISMANS = [
  {id:'tal_hp', name:'ใบยันต์เพิ่มพลังชีวิต', price:80, icon:'❤️', bonusHp:25, desc:'HP สูงสุด +25'},
  {id:'tal_mp', name:'ใบยันต์เพิ่มมานา', price:80, icon:'💠', bonusMp:20, desc:'MP สูงสุด +20'},
  {id:'tal_crit', name:'ใบยันต์คมกริบ', price:150, icon:'🔯', bonusCrit:0.08, desc:'โอกาสคริติคอล +8%'},
  {id:'tal_gold', name:'ใบยันต์โชคลาภ', price:150, icon:'🍀', bonusGoldMult:0.2, desc:'ทองที่เก็บได้ +20%'},
  {id:'tal_def', name:'ใบยันต์กันปีศาจ', price:200, icon:'🕉️', bonusDef:6, desc:'ค่าป้องกัน +6'},
];

function itemById(id){
  return WEAPONS.find(i=>i.id===id) || ARMORS.find(i=>i.id===id) || POTIONS.find(i=>i.id===id) || TRINKETS.find(i=>i.id===id)
    || Object.values(LEGEND_WEAPONS).find(i=>i.id===id) || HIDES.find(i=>i.id===id) || TALISMANS.find(i=>i.id===id);
}

// ---------- Monster templates ----------
const MONSTER_TYPES = [
  {type:'rat', name:'หนูยักษ์', hp:18, dmg:3, exp:4, gold:[1,4], speed:0.6, color:'#8a6a4a', size:14, zones:['plains','forest'], skill:null, hide:'h_rat'},
  {type:'slime', name:'สไลม์เขียว', hp:26, dmg:4, exp:6, gold:[2,6], speed:0.4, color:'#4ade80', size:16, zones:['plains','swamp'], skill:null, hide:'h_slime'},
  {type:'goblin', name:'ก็อบลิน', hp:40, dmg:6, exp:10, gold:[4,10], speed:0.9, color:'#5c7a3a', size:16, zones:['forest','plains'], skill:'poke', hide:'h_goblin'},
  {type:'skeleton', name:'โครงกระดูก', hp:55, dmg:8, exp:15, gold:[6,14], speed:0.8, color:'#d8d8c8', size:17, zones:['forest','swamp'], skill:'boneThrow', hide:'h_skeleton'},
  {type:'archer_gob', name:'ก็อบลินธนู', hp:38, dmg:7, exp:14, gold:[5,12], speed:0.7, color:'#7a9a3a', size:16, zones:['plains','swamp'], skill:'arrowShot', ranged:true, hide:'h_archergob'},
  {type:'ogre', name:'โอกร์', hp:120, dmg:16, exp:35, gold:[15,30], speed:0.55, color:'#a05a3a', size:24, zones:['swamp','forest'], skill:'smash', hide:'h_ogre'},
  {type:'wraith', name:'วิญญาณเร่ร่อน', hp:70, dmg:12, exp:22, gold:[8,18], speed:1.1, color:'#8a6ad0', size:16, zones:['swamp','bossLair'], skill:'drain', hide:'h_wraith'},
];
const BOSS_TEMPLATE = {type:'dragonlord', name:'ราชันมังกรเพลิง', hp:1400, dmg:28, exp:400, gold:[200,400], speed:0.5, color:'#d0342a', size:46, skill:'fireBreath', hide:'h_dragon'};

let entityId = 0;
function nextId(){ return ++entityId; }

// ---------- Skills & Classes ----------
// Each class has 4 leveled skills (slot 1-4), unlocked progressively by level.
// Mount is a universal 5th slot handled separately (bought from the stablemaster NPC).
const CLASS_DATA = {
  warrior: {
    name:'นักรบ', icon:'⚔️', desc:'สายบู๊ เลือดหนา ดาเมจใกล้ตัวสูง เหมาะกับมือใหม่',
    baseHp:130, baseMp:30, baseSpeed:2.9, baseAtkRange:52, baseDmgBonus:1.25,
    skills: {
      1: {id:'slash', name:'ฟันดาบ', icon:'⚔️', cd:1.0, mp:0, unlockLv:1, type:'melee'},
      2: {id:'whirlwind', name:'ฟันหมุน (AoE)', icon:'🌀', cd:5.0, mp:12, unlockLv:3, type:'aoe'},
      3: {id:'battleshout', name:'เสียงคำราม (บัฟ)', icon:'📣', cd:12.0, mp:10, unlockLv:5, type:'buff'},
      4: {id:'leapstrike', name:'พุ่งฟาด', icon:'💥', cd:6.0, mp:14, unlockLv:8, type:'leap'},
    }
  },
  mage: {
    name:'เวทมนตร์', icon:'🔮', desc:'สายเวท โจมตีระยะไกลแรง แต่เลือดบางเป็นพิเศษ',
    baseHp:78, baseMp:90, baseSpeed:2.5, baseAtkRange:0, baseDmgBonus:1.5,
    skills: {
      1: {id:'firebolt', name:'ธนูไฟ', icon:'🔥', cd:0.7, mp:5, unlockLv:1, type:'projectile'},
      2: {id:'fireball', name:'ลูกไฟใหญ่', icon:'☄️', cd:3.0, mp:15, unlockLv:3, type:'projectile_big'},
      3: {id:'frostnova', name:'ธารน้ำแข็ง (AoE)', icon:'❄️', cd:7.0, mp:20, unlockLv:5, type:'aoe'},
      4: {id:'meteor', name:'อุกกาบาต', icon:'🌠', cd:14.0, mp:35, unlockLv:8, type:'meteor'},
    }
  },
  support: {
    name:'ซับพอร์ต', icon:'✨', desc:'สายเสริม รักษาตัวเองและป้องกันได้เก่ง เอาชีวิตรอดง่าย',
    baseHp:100, baseMp:75, baseSpeed:2.7, baseAtkRange:46, baseDmgBonus:0.9,
    skills: {
      1: {id:'poke', name:'จิ้มไม้เท้า', icon:'🥍', cd:1.0, mp:0, unlockLv:1, type:'melee'},
      2: {id:'heal', name:'รักษา', icon:'💚', cd:6.0, mp:20, unlockLv:3, type:'heal'},
      3: {id:'shield', name:'โล่พลัง', icon:'🛡️', cd:10.0, mp:18, unlockLv:5, type:'shield'},
      4: {id:'sanctuary', name:'เขตศักดิ์สิทธิ์', icon:'⛲', cd:16.0, mp:30, unlockLv:8, type:'sanctuary'},
    }
  },
  archer: {
    name:'นักธนู', icon:'🏹', desc:'สายธนู แม่นยำ ระยะไกล ความเร็วสูง หลบหลีกคล่องแคล่ว',
    baseHp:95, baseMp:55, baseSpeed:3.1, baseAtkRange:0, baseDmgBonus:1.3,
    skills: {
      1: {id:'quickshot', name:'ยิงธนู', icon:'🏹', cd:0.55, mp:4, unlockLv:1, type:'projectile'},
      2: {id:'multishot', name:'ยิงกระจาย', icon:'🎯', cd:4.0, mp:14, unlockLv:3, type:'multishot'},
      3: {id:'snaretrap', name:'กับดักหนาม', icon:'🪤', cd:8.0, mp:16, unlockLv:5, type:'trap'},
      4: {id:'arrowrain', name:'ฝนธนู', icon:'🌧️', cd:13.0, mp:32, unlockLv:8, type:'arrowrain'},
    }
  }
};
const MOUNT_SKILL = {id:'mount', name:'ขี่พาหนะ', cd:1.0, mp:0};

// ---------- Ultimate skills (slot 6) — taught by the Grandmaster NPC, not by leveling ----------
const ULTIMATE_REQ_LEVEL = 10;
const ULTIMATE_REQ_GOLD = 250;
const ULTIMATE_SKILLS = {
  warrior: {id:'bladestorm', name:'พายุใบดาบ', icon:'🌪️', cd:20.0, mp:40, type:'ultimate_warrior', desc:'พุ่งฟันรอบตัวรัวๆ ใส่ทุกเป้าหมายใกล้ตัวหลายครั้งติดกัน'},
  mage: {id:'arcaneblast', name:'มหันตภัยเวทมนตร์', icon:'💫', cd:22.0, mp:55, type:'ultimate_mage', desc:'ยิงลำแสงเวทพลังมหาศาลทะลุทะลวงทุกเป้าหมายตรงหน้า'},
  support: {id:'divinegrace', name:'พรสวรรค์แห่งเทพ', icon:'🕊️', cd:26.0, mp:50, type:'ultimate_support', desc:'ฟื้นฟู HP/MP เต็ม พร้อมอมตะชั่วคราว'},
  archer: {id:'stormvolley', name:'ห่าธนูมหาประลัย', icon:'🏹✨', cd:22.0, mp:45, type:'ultimate_archer', desc:'ยิงธนูรัวใส่ทุกศัตรูที่อยู่รอบตัวในระยะไกล'},
};

// ---------- Per-class effect colors, used by the skill-cast particle FX ----------
const CLASS_FX_COLOR = { warrior:'#ff5533', mage:'#66aaff', support:'#66ffaa', archer:'#ccff66' };

// ---------- Legendary weapons — sold only by the Master Blacksmith NPC ----------
const LEGEND_WEAPONS = {
  warrior: {id:'w_legend_axe', name:'ขวานสายฟ้าอสูร', dmg:45, price:650, icon:'🪓', reqLv:12},
  mage: {id:'w_legend_staff', name:'คทาดาวตก', dmg:40, price:650, icon:'🔮', reqLv:12},
  support: {id:'w_legend_rod', name:'ไม้เท้าแสงสวรรค์', dmg:30, price:600, icon:'🥍', reqLv:12},
  archer: {id:'w_legend_bow', name:'ธนูสายลมมรณะ', dmg:42, price:650, icon:'🏹', reqLv:12},
};

// ---------- Quests ----------
const QUEST_LIST = [
  {id:'q1', title:'กำจัดหนูยักษ์', desc:'ฆ่าหนูยักษ์ 5 ตัว', target:'rat', count:5, rewardGold:30, rewardExp:20},
  {id:'q2', title:'ล้างป่าจากก็อบลิน', desc:'ฆ่าก็อบลิน 8 ตัว', target:'goblin', count:8, rewardGold:60, rewardExp:45, requires:'q1'},
  {id:'q3', title:'ปราบโครงกระดูก', desc:'ฆ่าโครงกระดูก 6 ตัว', target:'skeleton', count:6, rewardGold:90, rewardExp:70, requires:'q2'},
  {id:'q4', title:'นักล่าโอกร์', desc:'ฆ่าโอกร์ 4 ตัว', target:'ogre', count:4, rewardGold:150, rewardExp:120, requires:'q3'},
  {id:'q5', title:'ผู้พิชิตราชันมังกร', desc:'ปราบราชันมังกรเพลิงในรังบอส', target:'dragonlord', count:1, rewardGold:500, rewardExp:400, requires:'q4'},
];

// ---------- Global game state ----------
// gameState: 'title' -> 'select' -> 'playing' -> 'dead' (dead pauses sim, then back to 'playing')
let gameState = 'title';

const player = {
  x: 300, y: 250, r: 14,
  class: null,
  hp: 100, maxhp: 100, mp: 50, maxmp: 50,
  level: 1, exp: 0, expNext: 40,
  gold: 25, kills: 0,
  weapon: 'w_stick', armor: 'a_cloth', talisman: null,
  inventory: {}, // itemId -> count (potions/trinkets/spare gear)
  quests: {}, // qid -> {progress, done, claimed}
  facing: 1,
  speed: 2.6,
  mounted: false,
  vx: 0, vy: 0,
  invuln: 0,
  attackRange: 46,
  dmgBonus: 1,
  cooldowns: {}, // keyed dynamically by skill id
  dashTimer: 0,
  shield: 0,       // support skill: temporary damage absorb
  buffUntil: 0, buffDmgMult: 1, // warrior battle shout
  unlockedSkills: {}, // skillId -> true, filled in as level thresholds are passed
  unlockedMount: false,
  hasUltimate: false,
};
player.inventory['p_small'] = 2;

function setClass(cls){
  const cd = CLASS_DATA[cls];
  player.class = cls;
  player.maxhp = cd.baseHp; player.hp = cd.baseHp;
  player.maxmp = cd.baseMp; player.mp = cd.baseMp;
  player.speed = cd.baseSpeed;
  player.attackRange = cd.baseAtkRange || 46;
  player.dmgBonus = cd.baseDmgBonus;
  for (let slot=1; slot<=4; slot++){
    const sk = cd.skills[slot];
    player.cooldowns[sk.id] = 0;
    if (sk.unlockLv <= player.level) player.unlockedSkills[sk.id] = true;
  }
  player.cooldowns['mount'] = 0;
  player.cooldowns['ultimate'] = 0;
  refreshSkillBarIcons();
}

function refreshSkillBarIcons(){
  if (!player.class) return;
  const cd = CLASS_DATA[player.class];
  for (let slot=1; slot<=4; slot++){
    const sk = cd.skills[slot];
    const btn = document.getElementById('skill-' + slot);
    btn.querySelector('.skill-icon').textContent = sk.icon;
    btn.title = sk.name + (sk.mp ? ` (MP ${sk.mp})` : '') + ` — ปลดล็อกที่ Lv.${sk.unlockLv}`;
    const locked = !player.unlockedSkills[sk.id];
    btn.querySelector('.lock-icon').classList.toggle('hidden', !locked);
    btn.classList.toggle('disabled-skill', locked);
  }
  const ult = ULTIMATE_SKILLS[player.class];
  const ultBtn = document.getElementById('skill-6');
  if (ultBtn && ult){
    ultBtn.querySelector('.skill-icon').textContent = ult.icon;
    ultBtn.title = player.hasUltimate
      ? `${ult.name} (MP ${ult.mp}) — ${ult.desc}`
      : `${ult.name} — เรียนรู้ได้จากปรมาจารย์ในหมู่บ้านป่าลึก (Lv.${ULTIMATE_REQ_LEVEL}, 💰${ULTIMATE_REQ_GOLD})`;
    ultBtn.querySelector('.lock-icon').classList.toggle('hidden', player.hasUltimate);
    ultBtn.classList.toggle('disabled-skill', !player.hasUltimate);
  }
}

function checkSkillUnlocks(){
  if (!player.class) return;
  const cd = CLASS_DATA[player.class];
  for (let slot=1; slot<=4; slot++){
    const sk = cd.skills[slot];
    if (!player.unlockedSkills[sk.id] && player.level >= sk.unlockLv){
      player.unlockedSkills[sk.id] = true;
      toast(`ปลดล็อกสกิลใหม่: ${sk.icon} ${sk.name}!`, '#66ddff');
    }
  }
  refreshSkillBarIcons();
}

const monsters = [];
const bots = []; // fake other "players"
const projectiles = [];
const groundItems = []; // dropped loot on the ground
const floatingTexts = [];
const particles = []; // per-class skill visual effects (bursts, rings, trails, sparkles)
const traps = []; // archer snare traps placed on the ground
let boss = null;
let bossActive = false;

// ---------- Particle FX helpers (used by skill casts/impacts for visual flavor per class) ----------
function spawnParticles(x, y, opts){
  const {
    count=10, color='#fff', speed=2, life=0.5, size=3, spread=Math.PI*2,
    baseAngle=0, gravity=0, shape='circle', shrink=true,
  } = opts || {};
  for (let i=0;i<count;i++){
    const ang = baseAngle + (Math.random()-0.5)*spread;
    const sp = speed * rand(0.4,1.1);
    particles.push({
      x, y, vx: Math.cos(ang)*sp, vy: Math.sin(ang)*sp,
      life, maxLife: life, color, size: size*rand(0.7,1.2), gravity, shape, shrink,
    });
  }
}
function spawnRing(x, y, opts){
  const { count=16, radius=20, color='#fff', life=0.5, size=3, outward=2.5 } = opts || {};
  for (let i=0;i<count;i++){
    const ang = (Math.PI*2/count)*i;
    particles.push({
      x: x+Math.cos(ang)*radius, y: y+Math.sin(ang)*radius,
      vx: Math.cos(ang)*outward, vy: Math.sin(ang)*outward,
      life, maxLife: life, color, size, gravity:0, shape:'circle', shrink:true,
    });
  }
}
function updateParticles(dt){
  for (let i=particles.length-1;i>=0;i--){
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0){ particles.splice(i,1); continue; }
    p.x += p.vx; p.y += p.vy;
    p.vy += (p.gravity||0);
    p.vx *= 0.96; p.vy *= 0.96;
  }
}
function drawParticles(){
  for (const p of particles){
    const sx = p.x-camera.x, sy = p.y-camera.y;
    const t = clamp(p.life/p.maxLife, 0, 1);
    ctx.globalAlpha = t;
    ctx.fillStyle = p.color;
    const sz = p.shrink ? p.size*t : p.size;
    if (p.shape === 'square'){
      ctx.fillRect(sx-sz/2, sy-sz/2, sz, sz);
    } else if (p.shape === 'line'){
      ctx.strokeStyle = p.color; ctx.lineWidth = sz;
      ctx.beginPath(); ctx.moveTo(sx,sy); ctx.lineTo(sx-p.vx*2, sy-p.vy*2); ctx.stroke();
    } else {
      ctx.beginPath(); ctx.arc(sx, sy, Math.max(0.5,sz), 0, 7); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}
function updateTraps(dt){
  for (let i=traps.length-1;i>=0;i--){
    const t = traps[i];
    t.life -= dt;
    if (t.life <= 0){ traps.splice(i,1); continue; }
    if (t.triggered) continue;
    for (const m of monsters){
      if (dist(t.x,t.y,m.x,m.y) < t.radius){
        dealDamageToMonster(m, t.dmg, false);
        m.rootUntil = gameTime + t.rootTime;
        spawnRing(t.x, t.y, {count:14, radius:t.radius*0.6, color:'#8a5a2a', life:0.5, size:4, outward:3.5});
        t.triggered = true;
        break;
      }
    }
    if (!t.triggered && boss && bossActive && dist(t.x,t.y,boss.x,boss.y) < t.radius+boss.size){
      damageBoss(t.dmg, false);
      spawnRing(t.x, t.y, {count:14, radius:t.radius*0.6, color:'#8a5a2a', life:0.5, size:4, outward:3.5});
      t.triggered = true;
    }
  }
}
function drawTraps(){
  for (const t of traps){
    if (t.triggered) continue;
    const sx = t.x-camera.x, sy = t.y-camera.y;
    ctx.save(); ctx.translate(sx,sy);
    ctx.globalAlpha = 0.5 + Math.sin(gameTime*6)*0.15;
    ctx.strokeStyle = '#8a5a2a'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0,0,t.radius,0,7); ctx.stroke();
    ctx.font = '14px sans-serif'; ctx.textAlign='center'; ctx.fillText('🪤',0,5);
    ctx.restore(); ctx.globalAlpha = 1;
  }
}

const keys = {};
let mouse = {x:0,y:0,down:false};
let targetMonster = null;
let camera = {x:0,y:0};
let gameTime = 0;
let lastTs = 0;

function weaponDmg(){ return itemById(player.weapon).dmg * (player.buffDmgMult||1); }
function equippedTalisman(){ return TALISMANS.find(t=>t.id===player.talisman) || null; }
function talismanBonus(key){ const t = equippedTalisman(); return (t && t[key]) || 0; }
function armorDef(){ return itemById(player.armor).def + talismanBonus('bonusDef'); }
function critChance(base){ return base + talismanBonus('bonusCrit'); }
function equipTalisman(id){
  const oldT = equippedTalisman();
  const oldHp = oldT ? (oldT.bonusHp||0) : 0, oldMp = oldT ? (oldT.bonusMp||0) : 0;
  player.talisman = id;
  const newT = equippedTalisman();
  const newHp = newT ? (newT.bonusHp||0) : 0, newMp = newT ? (newT.bonusMp||0) : 0;
  const dHp = newHp - oldHp, dMp = newMp - oldMp;
  player.maxhp += dHp; player.hp = clamp(player.hp + Math.max(0,dHp), 0, player.maxhp);
  player.maxmp += dMp; player.mp = clamp(player.mp + Math.max(0,dMp), 0, player.maxmp);
}

function questProgress(monType){
  for (const q of QUEST_LIST){
    const st = player.quests[q.id];
    if (!st || st.done) continue;
    if (q.requires && !(player.quests[q.requires] && player.quests[q.requires].claimed)) continue;
    if (q.target === monType){
      st.progress = Math.min(q.count, st.progress+1);
      if (st.progress >= q.count){ st.done = true; toast(`เควสสำเร็จ: ${q.title}!`, '#ffd77a'); Sound.questDone(); }
    }
  }
}
// auto-accept first available quest chain (simulated quest board), unlocked as prior ones are claimed
function refreshAvailableQuests(){
  for (const q of QUEST_LIST){
    if (player.quests[q.id]) continue;
    if (q.requires && !(player.quests[q.requires] && player.quests[q.requires].claimed)) continue;
    player.quests[q.id] = {progress:0, done:false, claimed:false};
  }
}
refreshAvailableQuests();

// ---------- NPCs ----------
const npcs = [
  {id:'shopkeeper', name:'พ่อค้าอาวุธ', x:230, y:200, r:16, color:'#c9a227', icon:'🧙'},
  {id:'questgiver', name:'หัวหน้าหมู่บ้าน', x:380, y:160, r:16, color:'#4a90c9', icon:'🧑‍🌾'},
  {id:'stablemaster', name:'คนเลี้ยงม้า', x:200, y:340, r:16, color:'#8a5a2a', icon:'🐎'},
  {id:'shepherdkid', name:'เด็กเลี้ยงแกะ', x:450, y:380, r:14, color:'#e0c08a', icon:'🧒'},
  {id:'gmaster', name:'ปรมาจารย์ประจำสาย', x:250, y:1600, r:17, color:'#a866ff', icon:'🧙‍♂️'},
  {id:'tanner', name:'คนฟอกหนัง', x:150, y:750, r:16, color:'#7a5a3a', icon:'🧵'},
  {id:'herbalist', name:'นักสมุนไพร', x:350, y:780, r:15, color:'#5aa25a', icon:'🌿'},
  {id:'legendsmith', name:'ช่างตีเหล็กระดับเทพ', x:1500, y:1650, r:17, color:'#ff9933', icon:'🛠️'},
  {id:'fisherman', name:'ชาวประมง', x:750, y:1050, r:15, color:'#4a7a9a', icon:'🎣'},
  {id:'hunter', name:'นายพราน', x:950, y:1080, r:16, color:'#6a5a3a', icon:'🏕️'},
  {id:'villager4', name:'ชาวบ้านทุ่งหญ้า', x:1150, y:150, r:15, color:'#77aa55', icon:'👩‍🌾'},
  {id:'guard', name:'ทหารยาม', x:750, y:680, r:16, color:'#8a8a9a', icon:'💂'},
  {id:'innkeeper', name:'แม่ค้าโรงเตี๊ยม', x:950, y:720, r:15, color:'#c97a7a', icon:'🍲'},
];

// ---------- Spawning ----------
function spawnMonster(tpl, x, y){
  monsters.push({
    id: nextId(), type: tpl.type, name: tpl.name,
    x, y, hp: tpl.hp, maxhp: tpl.hp, dmg: tpl.dmg, exp: tpl.exp, goldRange: tpl.gold,
    speed: tpl.speed, color: tpl.color, size: tpl.size, skill: tpl.skill, ranged: !!tpl.ranged, hide: tpl.hide,
    homeX: x, homeY: y, state:'idle', atkCd: 0, skillCd: rand(2,5), aggroRange: 140, leashRange: 260,
    hitFlash: 0,
  });
}

function initialSpawns(){
  for (let i=0;i<70;i++){
    const zoneKeys = ['plains','forest','swamp'];
    const zk = choice(zoneKeys);
    const z = ZONES[zk];
    const candidates = MONSTER_TYPES.filter(m=>m.zones.includes(zk));
    const tpl = choice(candidates);
    let x, y, tries = 0;
    do { x = rand(z.x+30, z.x+z.w-30); y = rand(z.y+30, z.y+z.h-30); tries++; }
    while (isSafeZone(zoneAt(x,y)) && tries < 10);
    if (isSafeZone(zoneAt(x,y))) continue; // couldn't find a spot outside a village pocket, skip this one
    spawnMonster(tpl, x, y);
  }
}
initialSpawns();

function spawnBoss(){
  const z = ZONES.bossLair;
  boss = {
    id: nextId(), type: BOSS_TEMPLATE.type, name: BOSS_TEMPLATE.name,
    x: z.x+z.w/2, y: z.y+z.h/2, hp: BOSS_TEMPLATE.hp, maxhp: BOSS_TEMPLATE.hp,
    dmg: BOSS_TEMPLATE.dmg, exp: BOSS_TEMPLATE.exp, goldRange: BOSS_TEMPLATE.gold,
    speed: BOSS_TEMPLATE.speed, color: BOSS_TEMPLATE.color, size: BOSS_TEMPLATE.size,
    skill:'fireBreath', skillCd: 3, atkCd:0, hitFlash:0, phase:1, telegraph:0,
  };
}
spawnBoss();

// ---------- Bots (simulated fake players, purely visual + fake PvP) ----------
const BOT_NAMES = ['Arthas','Luna','Kaito','Nova','Ragna','Elowen','Draven','Mira','Zeph','Kira'];
function spawnBots(){
  for (let i=0;i<9;i++){
    const zk = choice(['village','plains','forest']);
    const z = ZONES[zk];
    bots.push({
      id: nextId(), name: choice(BOT_NAMES)+randi(1,99),
      x: rand(z.x+30,z.x+z.w-30), y: rand(z.y+30,z.y+z.h-30),
      hp: 100, maxhp:100, speed: rand(0.5,1.0),
      dir: rand(0,Math.PI*2), wanderT: rand(1,3),
      color: choice(['#e0a3ff','#a3d8ff','#ffd6a3','#a3ffb8','#ffa3c4']),
      state:'wander', target:null, atkCd:0, respawnT:0, mounted: Math.random()<0.2,
    });
  }
}
spawnBots();

// ---------- Combat helpers ----------
function dealDamageToMonster(mon, dmg, crit){
  mon.hp -= dmg; mon.hitFlash = 0.15;
  floatingTexts.push({x:mon.x, y:mon.y-20, text:(crit?'★':'')+Math.round(dmg), color: crit?'#ffdd33':'#ffffff', life:0.7, vy:-30});
  spawnParticles(mon.x, mon.y, {count: crit?14:7, color: crit?'#ffdd33':'#ffffff', speed:2.2, life:0.3, size:crit?4:3});
  if (crit) Sound.crit(); else Sound.hit();
  if (mon.hp <= 0) killMonster(mon);
}
function killMonster(mon){
  const idx = monsters.indexOf(mon);
  if (idx>=0) monsters.splice(idx,1);
  player.kills++; document.getElementById('killcount-badge').textContent = '☠ ' + player.kills;
  gainExp(mon.exp);
  const g = randi(mon.goldRange[0], mon.goldRange[1]);
  groundItems.push({id:nextId(), x:mon.x+rand(-8,8), y:mon.y+rand(-8,8), kind:'gold', amount:g, life: 20});
  // hides/pelts — the main "always something to sell" drop
  if (mon.hide && Math.random() < 0.6){
    groundItems.push({id:nextId(), x:mon.x+rand(-10,10), y:mon.y+rand(-10,10), kind:'item', itemId: mon.hide, life: 25});
  }
  // chance to drop item
  if (Math.random() < 0.35){
    const pool = [...POTIONS, ...TRINKETS];
    const it = choice(pool);
    groundItems.push({id:nextId(), x:mon.x+rand(-12,12), y:mon.y+rand(-12,12), kind:'item', itemId: it.id, life: 25});
  }
  if (Math.random() < 0.05){
    const it = choice([...WEAPONS.slice(1), ...ARMORS.slice(1)]);
    groundItems.push({id:nextId(), x:mon.x, y:mon.y, kind:'item', itemId: it.id, life: 30});
  }
  questProgress(mon.type);
  Sound.death();
  if (targetMonster === mon) targetMonster = null;
  setTimeout(()=> {
    const tpl = MONSTER_TYPES.find(t=>t.type===mon.type);
    const rx = mon.homeX + rand(-40,40), ry = mon.homeY + rand(-40,40);
    if (tpl && !isSafeZone(zoneAt(rx,ry))) spawnMonster(tpl, rx, ry);
  }, rand(8000,16000));
}
function killBoss(){
  toast(`ปราบ ${boss.name} สำเร็จ!!`, '#ff6666');
  gainExp(boss.exp);
  const g = randi(boss.goldRange[0], boss.goldRange[1]);
  groundItems.push({id:nextId(), x:boss.x, y:boss.y, kind:'gold', amount:g, life: 40});
  groundItems.push({id:nextId(), x:boss.x+20, y:boss.y, kind:'item', itemId:'w_dragon', life:60});
  groundItems.push({id:nextId(), x:boss.x-20, y:boss.y, kind:'item', itemId:'a_dragon', life:60});
  groundItems.push({id:nextId(), x:boss.x, y:boss.y+20, kind:'item', itemId:'h_dragon', life:60});
  questProgress('dragonlord');
  Sound.death();
  bossActive = false;
  document.getElementById('boss-hud').classList.add('hidden');
  boss = null;
  setTimeout(spawnBoss, 45000);
}
function gainExp(n){
  player.exp += n;
  while (player.exp >= player.expNext){
    player.exp -= player.expNext;
    player.level++;
    player.expNext = Math.round(player.expNext * 1.35);
    player.maxhp += 18; player.hp = player.maxhp;
    player.maxmp += 8; player.mp = player.maxmp;
    Sound.levelup();
    toast(`เลเวลอัพ! ตอนนี้เลเวล ${player.level}`, '#7CFC00');
    checkSkillUnlocks();
  }
  document.getElementById('lvl-badge').textContent = 'Lv.' + player.level;
}
function playerTakeDamage(dmg){
  if (player.invuln > 0 || gameState !== 'playing') return;
  let reduced = Math.max(1, dmg - armorDef()*0.5);
  if (player.shield > 0){
    const absorbed = Math.min(player.shield, reduced);
    player.shield -= absorbed;
    reduced -= absorbed;
    if (absorbed > 0) floatingTexts.push({x:player.x, y:player.y-32, text:'🛡'+Math.round(absorbed), color:'#66ccff', life:0.6, vy:-25});
  }
  if (reduced <= 0) return;
  player.hp -= reduced;
  player.invuln = 0.3;
  floatingTexts.push({x:player.x, y:player.y-20, text:'-'+Math.round(reduced), color:'#ff5555', life:0.7, vy:-30});
  if (player.hp <= 0){
    player.hp = 0;
    showDeathScreen();
  }
}
function showDeathScreen(){
  gameState = 'dead';
  const lost = Math.floor(player.gold*0.1);
  player.gold = Math.max(0, player.gold - lost);
  document.getElementById('death-stats').innerHTML =
    `เลเวลปัจจุบัน: <b>${player.level}</b><br>จำนวนมอนสเตอร์ที่ปราบ: <b>${player.kills}</b><br>ทองที่เสียไป: <b>${lost}</b> 💰`;
  document.getElementById('screen-death').classList.remove('hidden');
  Sound.death();
}
function respawnPlayer(){
  player.x = 300; player.y = 250; player.hp = player.maxhp; player.mp = player.maxmp;
  player.shield = 0;
  targetMonster = null;
  document.getElementById('screen-death').classList.add('hidden');
  document.getElementById('screen-title').classList.remove('hidden');
  gameState = 'title';
}

// ---------- Skills execution (slot-based, depends on chosen class) ----------
function hitNearestTarget(dmg, crit){
  const target = targetMonster || nearestMonsterInRange(player.attackRange+10);
  if (target){ dealDamageToMonster(target, dmg, crit); return true; }
  if (boss && bossActive && dist(player.x,player.y,boss.x,boss.y) < player.attackRange+30){ damageBoss(dmg, crit); return true; }
  toast('ไม่มีเป้าหมายในระยะ', '#aaaaaa');
  return false;
}
function aoeAroundPlayer(dmg, radius, color){
  let hitAny = false;
  for (const m of monsters){
    if (dist(player.x,player.y,m.x,m.y) < radius){ dealDamageToMonster(m, dmg, false); hitAny = true; }
  }
  if (boss && bossActive && dist(player.x,player.y,boss.x,boss.y) < radius+boss.size){ damageBoss(dmg, false); hitAny = true; }
  floatingTexts.push({x:player.x, y:player.y-radius, text:'💥', color: color||'#fff', life:0.5, vy:-10});
  return hitAny;
}
function meleeSwingFX(){
  const color = CLASS_FX_COLOR[player.class] || '#ddddee';
  const angle = player.facing >= 0 ? 0 : Math.PI;
  spawnParticles(player.x+player.facing*18, player.y, {count:7, color, speed:3, life:0.2, size:4, spread:Math.PI*0.8, baseAngle:angle, shape:'line'});
}

function tryUseSkillSlot(slot){
  if (gameState !== 'playing') return;
  if (slot === 'mount'){ useMountSkill(); return; }
  if (slot === 'ultimate'){ useUltimateSkill(); return; }
  if (!player.class) return;
  const sk = CLASS_DATA[player.class].skills[slot];
  if (!sk) return;
  if (!player.unlockedSkills[sk.id]){ toast(`สกิลนี้จะปลดล็อกที่เลเวล ${sk.unlockLv}`, '#ffaa66'); Sound.denied(); return; }
  if (player.cooldowns[sk.id] > 0){ Sound.denied(); flashSkillDenied(slot); return; }
  if (player.mp < sk.mp){ toast('มานาไม่พอ', '#66aaff'); Sound.denied(); return; }

  const dmgBase = () => weaponDmg()*player.dmgBonus + player.level*1.2;
  const fx = CLASS_FX_COLOR[player.class] || '#fff';
  const facingAngle = player.facing >= 0 ? 0 : Math.PI;

  switch (sk.type){
    case 'melee': {
      player.mp -= sk.mp;
      const crit = Math.random() < critChance(0.2);
      hitNearestTarget(dmgBase()*1.4*(crit?1.8:1), crit);
      spawnParticles(player.x+player.facing*18, player.y, {count:8, color:fx, speed:3, life:0.25, size:4, spread:Math.PI*0.9, baseAngle:facingAngle, shape:'line'});
      Sound.skillCast();
      break;
    }
    case 'projectile': case 'projectile_big': {
      player.mp -= sk.mp;
      const big = sk.type === 'projectile_big';
      const angle = Math.atan2(mouse.wy - player.y, mouse.wx - player.x);
      projectiles.push({
        id: nextId(), x: player.x, y: player.y, vx: Math.cos(angle)*(big?6.5:8), vy: Math.sin(angle)*(big?6.5:8),
        dmg: dmgBase()*(big?2.2:1.3), life: 1.4, from:'player', color: big?'#ff5522':'#ff9944', size: big?9:6,
      });
      spawnParticles(player.x, player.y, {count:big?10:6, color:big?'#ff8844':'#ffcc66', speed:1.5, life:0.3, size:big?5:3, baseAngle:angle, spread:0.6});
      Sound.fireball();
      break;
    }
    case 'aoe': {
      player.mp -= sk.mp;
      const radius = 90;
      const col = sk.id==='frostnova' ? '#88ddff' : '#ffaa33';
      aoeAroundPlayer(dmgBase()*1.3, radius, col);
      spawnRing(player.x, player.y, {count:20, radius:radius*0.5, color:col, life:0.4, size:5, outward:3});
      Sound.skillCast();
      break;
    }
    case 'buff': {
      player.mp -= sk.mp;
      player.buffDmgMult = 1.5; player.buffUntil = gameTime + 8;
      toast('พลังโจมตี +50% เป็นเวลา 8 วินาที!', '#ffcc66');
      spawnRing(player.x, player.y, {count:16, radius:36, color:'#ffcc66', life:0.6, size:4, outward:1.2});
      Sound.skillCast();
      break;
    }
    case 'leap': {
      player.mp -= sk.mp;
      player.dashTimer = 0.22;
      const crit = Math.random() < critChance(0.25);
      hitNearestTarget(dmgBase()*2.2*(crit?1.8:1), crit);
      spawnParticles(player.x, player.y, {count:10, color:'#ccaa77', speed:2, life:0.35, size:4, baseAngle:facingAngle+Math.PI, spread:0.8});
      Sound.dash();
      break;
    }
    case 'heal': {
      player.mp -= sk.mp;
      const amt = 40 + player.level*4;
      player.hp = Math.min(player.maxhp, player.hp + amt);
      floatingTexts.push({x:player.x, y:player.y-20, text:'+'+amt, color:'#66ff88', life:0.8, vy:-30});
      spawnParticles(player.x, player.y+10, {count:12, color:'#66ff88', speed:1.2, life:0.7, size:4, baseAngle:-Math.PI/2, spread:0.9, gravity:-0.03});
      Sound.heal();
      break;
    }
    case 'shield': {
      player.mp -= sk.mp;
      player.shield = 40 + player.level*4;
      toast('ได้รับโล่พลังป้องกันความเสียหาย!', '#66ccff');
      spawnRing(player.x, player.y, {count:14, radius:22, color:'#66ccff', life:0.9, size:3, outward:0.4});
      Sound.skillCast();
      break;
    }
    case 'sanctuary': {
      player.mp -= sk.mp;
      player.hp = Math.min(player.maxhp, player.hp + 60);
      player.shield += 50;
      toast('เขตศักดิ์สิทธิ์: ฟื้นฟู HP และเสริมโล่!', '#aaffcc');
      spawnRing(player.x, player.y, {count:24, radius:60, color:'#ffee99', life:0.7, size:5, outward:2.2});
      spawnParticles(player.x, player.y, {count:14, color:'#aaffcc', speed:1, life:0.8, size:4, baseAngle:-Math.PI/2, spread:1.6, gravity:-0.02});
      Sound.heal();
      break;
    }
    case 'meteor': {
      player.mp -= sk.mp;
      const tx = mouse.wx, ty = mouse.wy;
      toast('☄️ อุกกาบาตกำลังตก!', '#ff8844');
      spawnParticles(tx, ty-140, {count:6, color:'#ff5522', speed:0.5, life:0.7, size:5, baseAngle:Math.PI/2, spread:0.2, gravity:0.5});
      setTimeout(() => {
        for (const m of monsters){ if (dist(tx,ty,m.x,m.y) < 100) dealDamageToMonster(m, dmgBase()*3.2, false); }
        if (boss && bossActive && dist(tx,ty,boss.x,boss.y) < 100+boss.size) damageBoss(dmgBase()*3.2, false);
        floatingTexts.push({x:tx, y:ty, text:'💥💥💥', color:'#ff5522', life:0.6, vy:-10});
        spawnRing(tx, ty, {count:26, radius:60, color:'#ff8844', life:0.5, size:6, outward:3.5});
      }, 700);
      Sound.fireball();
      break;
    }
    case 'multishot': {
      player.mp -= sk.mp;
      const baseAng = Math.atan2(mouse.wy - player.y, mouse.wx - player.x);
      [-0.28, 0, 0.28].forEach(off => {
        const ang = baseAng + off;
        projectiles.push({
          id: nextId(), x: player.x, y: player.y, vx: Math.cos(ang)*8.5, vy: Math.sin(ang)*8.5,
          dmg: dmgBase()*0.9, life: 1.2, from:'player', color:'#ccff66', size: 5,
        });
      });
      spawnParticles(player.x, player.y, {count:8, color:'#ccff66', speed:1.5, life:0.25, size:3, baseAngle:baseAng, spread:0.7});
      Sound.skillCast();
      break;
    }
    case 'trap': {
      player.mp -= sk.mp;
      traps.push({id:nextId(), x:player.x, y:player.y, radius:44, dmg:dmgBase()*2.4, rootTime:2.2, life:14, triggered:false});
      spawnRing(player.x, player.y, {count:12, radius:20, color:'#8a5a2a', life:0.4, size:4, outward:1.5});
      toast('วางกับดักหนามแล้ว', '#ccaa77');
      Sound.dash();
      break;
    }
    case 'arrowrain': {
      player.mp -= sk.mp;
      const tx = mouse.wx, ty = mouse.wy;
      toast('🌧️ ฝนธนูกำลังตก!', '#ccff66');
      spawnParticles(tx, ty-120, {count:10, color:'#ccff66', speed:0.6, life:0.6, size:4, baseAngle:Math.PI/2, spread:0.5, gravity:0.6});
      setTimeout(() => {
        for (const m of monsters){ if (dist(tx,ty,m.x,m.y) < 90) dealDamageToMonster(m, dmgBase()*2.8, false); }
        if (boss && bossActive && dist(tx,ty,boss.x,boss.y) < 90+boss.size) damageBoss(dmgBase()*2.8, false);
        floatingTexts.push({x:tx, y:ty, text:'🏹🏹🏹', color:'#ccff66', life:0.6, vy:-10});
        spawnRing(tx, ty, {count:20, radius:50, color:'#ccff66', life:0.4, size:4, outward:2.5});
      }, 550);
      Sound.fireball();
      break;
    }
  }
  player.cooldowns[sk.id] = sk.cd;
}

// ---------- Ultimate skill execution (slot 6, taught by the Grandmaster) ----------
function useUltimateSkill(){
  if (gameState !== 'playing' || !player.class) return;
  if (!player.hasUltimate){ toast('ยังไม่ได้เรียนรู้สกิลนี้ ลองคุยกับปรมาจารย์ในหมู่บ้านป่าลึก', '#ffaa66'); Sound.denied(); return; }
  const ult = ULTIMATE_SKILLS[player.class];
  if (player.cooldowns['ultimate'] > 0){ Sound.denied(); flashSkillDenied(6); return; }
  if (player.mp < ult.mp){ toast('มานาไม่พอ', '#66aaff'); Sound.denied(); return; }
  player.mp -= ult.mp;
  const dmgBase = weaponDmg()*player.dmgBonus + player.level*1.2;
  const fx = CLASS_FX_COLOR[player.class] || '#fff';

  switch (ult.type){
    case 'ultimate_warrior': {
      let hits = 0;
      const doHit = () => {
        aoeAroundPlayer(dmgBase*1.6, 110, '#ff3322');
        spawnRing(player.x, player.y, {count:26, radius:60, color:'#ff3322', life:0.35, size:6, outward:4});
        hits++;
        if (hits < 4) setTimeout(doHit, 220);
      };
      doHit();
      Sound.bossRoar();
      break;
    }
    case 'ultimate_mage': {
      const angle = Math.atan2(mouse.wy - player.y, mouse.wx - player.x);
      for (let i=0;i<3;i++){
        setTimeout(() => {
          projectiles.push({id:nextId(), x:player.x, y:player.y, vx:Math.cos(angle)*11, vy:Math.sin(angle)*11, dmg:dmgBase*2.6, life:1.6, from:'player', color:'#66aaff', size:12});
          spawnParticles(player.x, player.y, {count:12, color:'#66aaff', speed:2, life:0.3, size:5, baseAngle:angle, spread:0.3});
        }, i*120);
      }
      Sound.fireball();
      break;
    }
    case 'ultimate_support': {
      player.hp = player.maxhp; player.mp = Math.min(player.maxmp, player.mp + ult.mp + 40);
      player.invuln = 3.0;
      toast('อมตะชั่วคราว 3 วินาที! HP/MP เต็ม!', '#66ffaa');
      spawnRing(player.x, player.y, {count:30, radius:70, color:'#66ffaa', life:0.8, size:6, outward:2.6});
      Sound.heal();
      break;
    }
    case 'ultimate_archer': {
      const targets = [...monsters];
      if (boss && bossActive) targets.push(boss);
      let count = 0;
      for (const t of targets){
        if (dist(player.x,player.y,t.x,t.y) < 260){
          const ang = Math.atan2(t.y-player.y, t.x-player.x);
          setTimeout(() => {
            projectiles.push({id:nextId(), x:player.x, y:player.y, vx:Math.cos(ang)*10, vy:Math.sin(ang)*10, dmg:dmgBase*1.6, life:1.5, from:'player', color:'#ccff66', size:6});
          }, count*60);
          count++;
        }
      }
      spawnRing(player.x, player.y, {count:20, radius:30, color:'#ccff66', life:0.4, size:4, outward:3});
      Sound.skillCast();
      break;
    }
  }
  player.cooldowns['ultimate'] = ult.cd;
}

function useMountSkill(){
  if (player.cooldowns['mount'] > 0) return;
  if (!player.unlockedMount){
    toast('ยังไม่มีพาหนะ ลองคุยกับคนเลี้ยงม้าในหมู่บ้าน', '#ffaa66');
    Sound.denied();
    player.cooldowns['mount'] = 0.3;
    return;
  }
  player.mounted = !player.mounted;
  toast(player.mounted ? 'ขึ้นขี่ม้า! ความเร็ว +80%' : 'ลงจากม้า', '#ffd77a');
  player.cooldowns['mount'] = MOUNT_SKILL.cd;
}
function flashSkillDenied(slot){
  const btn = document.getElementById('skill-' + slot);
  if (!btn) return;
  btn.style.borderColor = '#ff4444';
  setTimeout(()=> btn.style.borderColor = '', 200);
}
function nearestMonsterInRange(range){
  let best = null, bd = range;
  for (const m of monsters){
    const d = dist(player.x,player.y,m.x,m.y);
    if (d <= bd){ bd = d; best = m; }
  }
  return best;
}
function damageBoss(dmg, crit){
  boss.hp -= dmg; boss.hitFlash = 0.15;
  floatingTexts.push({x:boss.x, y:boss.y-30, text:(crit?'★':'')+Math.round(dmg), color: crit?'#ffdd33':'#ffffff', life:0.7, vy:-30});
  spawnParticles(boss.x, boss.y, {count: crit?18:9, color: crit?'#ffdd33':'#ffaaaa', speed:2.6, life:0.32, size:crit?5:3.5});
  if (crit) Sound.crit(); else Sound.hit();
  if (boss.hp <= 0) killBoss();
}

// ---------- Input ----------
window.addEventListener('keydown', (e) => {
  keys[e.key.toLowerCase()] = true;
  if (['1','2','3','4'].includes(e.key)) tryUseSkillSlot(Number(e.key));
  if (e.key === '5') tryUseSkillSlot('mount');
  if (e.key === '6') tryUseSkillSlot('ultimate');
  if (e.key === 'Escape') closeModal();
});
window.addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });

canvas.addEventListener('mousemove', (e) => {
  const rect = canvas.getBoundingClientRect();
  mouse.x = e.clientX - rect.left; mouse.y = e.clientY - rect.top;
  mouse.wx = mouse.x + camera.x; mouse.wy = mouse.y + camera.y;
});
canvas.addEventListener('mousedown', (e) => {
  mouse.down = true;
  if (gameState !== 'playing') return;
  const rect = canvas.getBoundingClientRect();
  const wx = (e.clientX-rect.left) + camera.x, wy = (e.clientY-rect.top) + camera.y;

  // NPC click always takes priority — talking to someone should never fire a shot
  let npcClicked = null;
  for (const n of npcs){ if (dist(wx,wy,n.x,n.y) < n.r+20) npcClicked = n; }
  if (npcClicked){ interactNpc(npcClicked); return; }

  // find nearest monster/boss under the cursor, for targeting + melee-class direct attacks
  let clicked = null, bd = 9999;
  for (const m of monsters){
    const d = dist(wx,wy,m.x,m.y);
    if (d < m.size+8 && d < bd){ bd = d; clicked = m; }
  }
  if (boss){
    const d = dist(wx,wy,boss.x,boss.y);
    if (d < boss.size+10 && d < bd){ clicked = 'boss'; }
  }
  targetMonster = (clicked && clicked !== 'boss') ? clicked : null;

  const isRanged = player.class === 'mage' || player.class === 'archer';
  if (isRanged){
    // aim with the mouse, click anywhere (on a monster or open ground) to fire the basic ranged skill
    mouse.wx = wx; mouse.wy = wy;
    tryUseSkillSlot(1);
    return;
  }

  // melee classes: clicking a monster/boss in range strikes it directly
  if (clicked === 'boss'){
    if (dist(player.x,player.y,boss.x,boss.y) < player.attackRange+30){
      const crit = Math.random()<critChance(0.15);
      meleeSwingFX();
      damageBoss(weaponDmg() + player.level*0.8, crit);
    } else {
      moveToward(boss.x, boss.y);
    }
  } else if (clicked){
    if (dist(player.x,player.y,clicked.x,clicked.y) < player.attackRange){
      const crit = Math.random()<critChance(0.15);
      meleeSwingFX();
      dealDamageToMonster(clicked, weaponDmg() + player.level*0.8, crit);
    }
  }
});
window.addEventListener('mouseup', () => mouse.down = false);
function moveToward(){} // reserved (click-to-move not required; movement is WASD)

// ---------- Modal system (single strict overlay - fixes old "stuck black tab" bug) ----------
const overlay = document.getElementById('modal-overlay');
const modalContent = document.getElementById('modal-content');
document.getElementById('modal-close').addEventListener('click', closeModal);
overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });

function openModal(html){
  modalContent.innerHTML = html;
  overlay.classList.remove('hidden');
}
function closeModal(){
  overlay.classList.add('hidden');
  modalContent.innerHTML = '';
}

function interactNpc(npc){
  if (npc.id === 'shopkeeper') openShop();
  else if (npc.id === 'questgiver') openQuestLog();
  else if (npc.id === 'stablemaster'){
    if (!player.unlockedMount){
      if (player.gold >= 100){
        player.gold -= 100;
        player.unlockedMount = true;
        toast('ได้รับพาหนะแล้ว! กด 5 เพื่อขี่ม้า', '#ffd77a');
        Sound.buy();
      } else {
        openModal(`<h2>🐎 คนเลี้ยงม้า</h2><p>อยากได้ม้าคู่ใจไหม? ราคา 100 ทอง</p><p style="margin-top:8px;color:#ffaa66">เจ้ามีทอง ${player.gold} เท่านั้น</p>`);
      }
    } else {
      openModal(`<h2>🐎 คนเลี้ยงม้า</h2><p>เจ้ามีม้าอยู่แล้ว กด 5 เพื่อขึ้น-ลงจากหลังม้า!</p>`);
    }
  }
  else if (npc.id === 'gmaster') openGrandmaster();
  else if (npc.id === 'legendsmith') openLegendSmith();
  else if (npc.id === 'tanner') openTanner();
  else if (npc.id === 'herbalist') openHerbalist();
  else if (npc.id === 'innkeeper') openInnkeeper();
  else if (npc.id === 'villager4'){
    openModal(`<h2>👩‍🌾 ชาวบ้านทุ่งหญ้า</h2><p>ยินดีต้อนรับสู่หมู่บ้านทุ่งหญ้า นักผจญภัย! ที่นี่ปลอดภัยจากมอนสเตอร์ พักได้ตามสบาย</p>`);
  }
  else if (npc.id === 'shepherdkid'){
    openModal(`<h2>🧒 เด็กเลี้ยงแกะ</h2><p>พี่ๆ จะไปฆ่ามอนสเตอร์เหรอ! เก็บหนังสัตว์ไว้ด้วยนะ เอาไปขายได้ตังค์เยอะเลย!</p>`);
  }
  else if (npc.id === 'fisherman'){
    openModal(`<h2>🎣 ชาวประมง</h2><p>วันนี้ปลาไม่ค่อยกัดเลย... หนองน้ำแถวนี้เงียบสงบดีนะ เหมาะกับการพักผ่อน</p>`);
  }
  else if (npc.id === 'hunter'){
    openModal(`<h2>🏕️ นายพราน</h2><p>อยากได้หนังสัตว์ดีๆ ไปขายใช่ไหม? โอกร์กับก็อบลินแถวหนองบึงนี่แหละ หนังหนาดี ราคาดีด้วย</p>`);
  }
  else if (npc.id === 'guard'){
    openModal(`<h2>💂 ทหารยาม</h2><p>หมู่บ้านทุ่งกว้างแห่งนี้ปลอดภัยดี ข้าคอยเฝ้าระวังมอนสเตอร์ไม่ให้เข้ามาใกล้</p>`);
  }
  updateActionButtons();
}

// ---------- Tanner NPC: buys hides/pelts at a bonus price ----------
function openTanner(){
  const owned = Object.keys(player.inventory).filter(k=>HIDES.some(h=>h.id===k) && player.inventory[k]>0);
  const rows = owned.length ? owned.map(id => {
    const it = HIDES.find(h=>h.id===id);
    const bonusPrice = Math.round(it.price*1.3);
    return `<div class="shop-item"><span>${it.icon} ${it.name} x${player.inventory[id]} — 💰${bonusPrice}/ชิ้น (ราคาพิเศษ)</span>
      <button onclick="sellHideToTanner('${id}')">ขาย 1 ชิ้น</button></div>`;
  }).join('') : '<p style="color:#999">เจ้ายังไม่มีหนังสัตว์ให้ขายเลย ลองไปล่ามอนสเตอร์ดูสิ</p>';
  openModal(`<h2>🧵 คนฟอกหนัง</h2><p>ข้ารับซื้อหนังสัตว์ทุกชนิดในราคาสูงกว่าท้องตลาด!</p><p style="margin-top:6px;color:#ffd77a">ทองของเจ้า: 💰${player.gold}</p>${rows}`);
}
function sellHideToTanner(id){
  if (!player.inventory[id]) return;
  const it = HIDES.find(h=>h.id===id);
  player.inventory[id]--;
  player.gold += Math.round(it.price*1.3);
  Sound.coin();
  openTanner();
}
window.sellHideToTanner = sellHideToTanner;

// ---------- Herbalist NPC: sells potions at a discount ----------
function openHerbalist(){
  const rows = POTIONS.map(it => {
    const discPrice = Math.max(1, Math.round(it.price*0.8));
    const canAfford = player.gold >= discPrice;
    return `<div class="shop-item"><span>${it.icon} ${it.name} (heal ${it.heal}) — 💰${discPrice} <span style="color:#88cc88">(ลด 20%)</span></span>
      <button ${canAfford?'':'disabled'} onclick="buyFromHerbalist('${it.id}',${discPrice})">${canAfford?'ซื้อ':'ทองไม่พอ'}</button></div>`;
  }).join('');
  openModal(`<h2>🌿 นักสมุนไพร</h2><p>ยาที่ข้าปรุงเองราคาย่อมเยากว่าท้องตลาดนะ</p><p style="margin-top:6px;color:#ffd77a">ทองของเจ้า: 💰${player.gold}</p>${rows}`);
}
function buyFromHerbalist(id, price){
  if (player.gold < price) { Sound.denied(); return; }
  player.gold -= price;
  player.inventory[id] = (player.inventory[id]||0)+1;
  Sound.buy();
  toast(`ซื้อ ${itemById(id).name} แล้ว!`, '#88cc88');
  openHerbalist();
}
window.buyFromHerbalist = buyFromHerbalist;

// ---------- Innkeeper NPC: pay a small gold fee for a full HP/MP heal ----------
function openInnkeeper(){
  const cost = 20;
  const full = player.hp >= player.maxhp && player.mp >= player.maxmp;
  const canAfford = player.gold >= cost;
  let action;
  if (full) action = `<p style="margin-top:10px;color:#4a8a4a">เจ้า HP/MP เต็มอยู่แล้ว ไม่ต้องพักก็ได้</p>`;
  else if (!canAfford) action = `<p style="margin-top:10px;color:#ffaa66">ทองไม่พอ (ต้องการ 💰${cost})</p>`;
  else action = `<button onclick="restAtInn()" style="margin-top:10px;background:#c97a7a;border:none;color:#fff;padding:8px 16px;border-radius:6px;cursor:pointer;font-size:13px;">พักผ่อน (💰${cost})</button>`;
  openModal(`<h2>🍲 แม่ค้าโรงเตี๊ยม</h2><p>แวะพักทานข้าวสักมื้อไหม? HP/MP จะเต็มทันที</p>${action}`);
}
function restAtInn(){
  const cost = 20;
  if (player.gold < cost) { Sound.denied(); return; }
  player.gold -= cost;
  player.hp = player.maxhp; player.mp = player.maxmp;
  Sound.heal();
  toast('อิ่มหนำสำราญ! HP/MP เต็มแล้ว', '#c97a7a');
  openInnkeeper();
}
window.restAtInn = restAtInn;

// ---------- Grandmaster NPC: teaches the class ultimate skill (slot 6) ----------
function openGrandmaster(){
  if (!player.class){ closeModal(); return; }
  const ult = ULTIMATE_SKILLS[player.class];
  if (player.hasUltimate){
    openModal(`<h2>🧙‍♂️ ปรมาจารย์ประจำสาย</h2><p>เจ้าได้เรียนรู้ ${ult.icon} <b>${ult.name}</b> ไปแล้ว ใช้งานได้ด้วยปุ่ม 6</p><p style="margin-top:8px;color:#aaa">${ult.desc}</p>`);
    return;
  }
  const lvOk = player.level >= ULTIMATE_REQ_LEVEL;
  const goldOk = player.gold >= ULTIMATE_REQ_GOLD;
  let statusLine;
  if (!lvOk) statusLine = `<p style="margin-top:8px;color:#ffaa66">ต้องถึงเลเวล ${ULTIMATE_REQ_LEVEL} ก่อน (ตอนนี้ Lv.${player.level})</p>`;
  else if (!goldOk) statusLine = `<p style="margin-top:8px;color:#ffaa66">ต้องใช้ทอง ${ULTIMATE_REQ_GOLD} (เจ้ามี ${player.gold})</p>`;
  else statusLine = `<button onclick="learnUltimate()" style="margin-top:10px;background:#a866ff;border:none;color:#fff;padding:8px 16px;border-radius:6px;cursor:pointer;font-size:13px;">เรียนรู้ (💰${ULTIMATE_REQ_GOLD})</button>`;
  openModal(`<h2>🧙‍♂️ ปรมาจารย์ประจำสาย</h2>
    <p>ข้าจะสอนเคล็ดวิชาขั้นสูงสุดของสายเจ้าให้ได้ หากเจ้าพร้อม</p>
    <p style="margin-top:8px"><b>${ult.icon} ${ult.name}</b> — ${ult.desc}</p>
    <p style="margin-top:4px;color:#ccc">เงื่อนไข: เลเวล ${ULTIMATE_REQ_LEVEL}+ และทอง ${ULTIMATE_REQ_GOLD}</p>
    ${statusLine}`);
}
function learnUltimate(){
  if (player.hasUltimate || player.level < ULTIMATE_REQ_LEVEL || player.gold < ULTIMATE_REQ_GOLD) return;
  player.gold -= ULTIMATE_REQ_GOLD;
  player.hasUltimate = true;
  player.cooldowns['ultimate'] = 0;
  Sound.questDone();
  toast(`เรียนรู้สกิลสูงสุด: ${ULTIMATE_SKILLS[player.class].icon} ${ULTIMATE_SKILLS[player.class].name}!`, '#c299ff');
  refreshSkillBarIcons();
  openGrandmaster();
}
window.learnUltimate = learnUltimate;

// ---------- Master Blacksmith NPC: sells one exclusive weapon per class ----------
function openLegendSmith(){
  if (!player.class){ closeModal(); return; }
  const w = LEGEND_WEAPONS[player.class];
  const owned = player.weapon === w.id;
  const lvOk = player.level >= w.reqLv;
  const goldOk = player.gold >= w.price;
  let action;
  if (owned) action = `<p style="margin-top:10px;color:#4a8a4a">✔ เจ้าถืออาวุธนี้อยู่แล้ว</p>`;
  else if (!lvOk) action = `<p style="margin-top:10px;color:#ffaa66">ต้องถึงเลเวล ${w.reqLv} ก่อน (ตอนนี้ Lv.${player.level})</p>`;
  else if (!goldOk) action = `<p style="margin-top:10px;color:#ffaa66">ทองไม่พอ (ต้องการ 💰${w.price}, เจ้ามี ${player.gold})</p>`;
  else action = `<button onclick="buyLegendWeapon()" style="margin-top:10px;background:#ff9933;border:none;color:#1a1a1a;padding:8px 16px;border-radius:6px;cursor:pointer;font-size:13px;font-weight:bold;">ซื้อและสวมใส่ (💰${w.price})</button>`;
  openModal(`<h2>🛠️ ช่างตีเหล็กระดับเทพ</h2>
    <p>อาวุธชิ้นเอกนี้ตีขึ้นเฉพาะสำหรับสาย${CLASS_DATA[player.class].name}เท่านั้น หาซื้อที่ไหนไม่ได้อีกแล้ว</p>
    <p style="margin-top:8px"><b>${w.icon} ${w.name}</b> (dmg ${w.dmg}) — 💰${w.price}, ต้องการ Lv.${w.reqLv}</p>
    ${action}`);
}
function buyLegendWeapon(){
  const w = LEGEND_WEAPONS[player.class];
  if (player.level < w.reqLv || player.gold < w.price || player.weapon === w.id) { Sound.denied(); return; }
  player.gold -= w.price;
  player.weapon = w.id;
  Sound.buy();
  toast(`ได้รับอาวุธในตำนาน: ${w.icon} ${w.name}!`, '#ffcc66');
  openLegendSmith();
}
window.buyLegendWeapon = buyLegendWeapon;

// ---------- Shop UI ----------
function openShop(){
  renderShopTab('weapon');
}
function renderShopTab(tab){
  let items, title;
  if (tab==='weapon'){ items = WEAPONS; title='อาวุธ'; }
  else if (tab==='armor'){ items = ARMORS; title='เกราะ'; }
  else if (tab==='potion'){ items = POTIONS; title='ยาและของใช้'; }
  else if (tab==='talisman'){ items = TALISMANS; title='ใบยันต์'; }
  else { items = TRINKETS; title='ขายของ (Sell)'; }

  let rows = '';
  if (tab !== 'sell'){
    rows = items.map(it => {
      const owned = tab==='weapon' ? player.weapon===it.id : tab==='armor' ? player.armor===it.id : tab==='talisman' ? player.talisman===it.id : (player.inventory[it.id]||0);
      const canAfford = player.gold >= it.price;
      let btnLabel, disabled='';
      if (tab==='weapon' || tab==='armor' || tab==='talisman'){
        btnLabel = owned ? 'สวมใส่แล้ว' : (canAfford ? 'ซื้อ+สวม' : 'ทองไม่พอ');
        if (owned || !canAfford) disabled = 'disabled';
      } else {
        btnLabel = canAfford ? 'ซื้อ' : 'ทองไม่พอ';
        if (!canAfford) disabled = 'disabled';
      }
      return `<div class="shop-item">
        <span>${it.icon} ${it.name} ${it.dmg?`(dmg ${it.dmg})`:''}${it.def?`(def ${it.def})`:''}${it.heal?`(heal ${it.heal})`:''}${it.desc?`(${it.desc})`:''} — 💰${it.price}</span>
        <button ${disabled} onclick="buyItem('${tab}','${it.id}')">${btnLabel}</button>
      </div>`;
    }).join('');
  } else {
    const owned = Object.keys(player.inventory).filter(k => (TRINKETS.some(t=>t.id===k) || HIDES.some(h=>h.id===k)) && player.inventory[k]>0);
    rows = owned.length ? owned.map(id => {
      const it = itemById(id);
      return `<div class="shop-item"><span>${it.icon} ${it.name} x${player.inventory[id]} — 💰${it.price}/ชิ้น</span>
        <button onclick="sellItem('${id}')">ขาย 1 ชิ้น</button></div>`;
    }).join('') : '<p style="color:#999">ไม่มีของประดับหรือหนังสัตว์ให้ขาย</p>';
  }

  const html = `
    <h2>🏪 ร้านค้าประจำหมู่บ้าน — ${title}</h2>
    <p style="color:#ffd77a;margin-bottom:8px">ทองของเจ้า: 💰${player.gold}</p>
    <div class="tab-row">
      <button class="tab-btn ${tab==='weapon'?'active':''}" onclick="renderShopTab('weapon')">⚔️ อาวุธ</button>
      <button class="tab-btn ${tab==='armor'?'active':''}" onclick="renderShopTab('armor')">🛡️ เกราะ</button>
      <button class="tab-btn ${tab==='talisman'?'active':''}" onclick="renderShopTab('talisman')">🕉️ ใบยันต์</button>
      <button class="tab-btn ${tab==='potion'?'active':''}" onclick="renderShopTab('potion')">🧪 ยา</button>
      <button class="tab-btn ${tab==='sell'?'active':''}" onclick="renderShopTab('sell')">💰 ขายของ</button>
    </div>
    <div>${rows}</div>
  `;
  openModal(html);
}
function buyItem(tab, id){
  const it = itemById(id);
  if (player.gold < it.price) { Sound.denied(); return; }
  player.gold -= it.price;
  if (tab==='weapon') player.weapon = id;
  else if (tab==='armor') player.armor = id;
  else if (tab==='talisman') equipTalisman(id);
  else if (tab==='potion') player.inventory[id] = (player.inventory[id]||0)+1;
  Sound.buy();
  toast(`ซื้อ ${it.name} แล้ว!`, '#ffd77a');
  renderShopTab(tab);
}
function sellItem(id){
  const it = itemById(id);
  if (!player.inventory[id]) return;
  player.inventory[id]--;
  player.gold += it.price;
  Sound.coin();
  renderShopTab('sell');
}
window.buyItem = buyItem; window.sellItem = sellItem; window.renderShopTab = renderShopTab;

// ---------- Quest Log UI ----------
function openQuestLog(){
  let rows = QUEST_LIST.map(q => {
    const st = player.quests[q.id];
    if (!st) return `<div class="quest-item" style="opacity:0.4"><span>🔒 ${q.title} (ต้องทำเควสก่อนหน้าก่อน)</span></div>`;
    let action = '';
    if (st.done && !st.claimed) action = `<button onclick="claimQuest('${q.id}')">รับรางวัล</button>`;
    else if (st.claimed) action = `<span style="color:#4a8a4a">✔ สำเร็จแล้ว</span>`;
    else action = `<span style="color:#ccc">${st.progress}/${q.count}</span>`;
    return `<div class="quest-item ${st.claimed?'done':''}">
      <span><b>${q.title}</b><br><small style="color:#aaa">${q.desc} — 💰${q.rewardGold} / ⭐${q.rewardExp}exp</small></span>
      ${action}
    </div>`;
  }).join('');
  openModal(`<h2>📜 บันทึกเควส</h2>${rows}`);
}
function claimQuest(qid){
  const st = player.quests[qid];
  const q = QUEST_LIST.find(x=>x.id===qid);
  if (!st || !st.done || st.claimed) return;
  st.claimed = true;
  player.gold += q.rewardGold;
  gainExp(q.rewardExp);
  Sound.questDone();
  toast(`ได้รับรางวัล: 💰${q.rewardGold} ⭐${q.rewardExp}exp`, '#ffd77a');
  refreshAvailableQuests();
  openQuestLog();
}
window.claimQuest = claimQuest;

// ---------- Inventory UI ----------
function openInventory(){
  const w = itemById(player.weapon), a = itemById(player.armor);
  const t = equippedTalisman();
  let potRows = Object.keys(player.inventory).filter(k=>POTIONS.some(p=>p.id===k) && player.inventory[k]>0).map(id => {
    const it = itemById(id);
    return `<div class="inv-item"><span>${it.icon} ${it.name} x${player.inventory[id]}</span>
      <button onclick="usePotion('${id}')" style="background:#3a5a8a;border:none;color:#fff;padding:4px 10px;border-radius:5px;cursor:pointer;font-size:12px;">ใช้</button></div>`;
  }).join('') || '<p style="color:#999">ไม่มียา</p>';
  let trinketRows = Object.keys(player.inventory).filter(k=>TRINKETS.some(t=>t.id===k) && player.inventory[k]>0).map(id=>{
    const it = itemById(id);
    return `<div class="inv-item"><span>${it.icon} ${it.name} x${player.inventory[id]}</span></div>`;
  }).join('') || '<p style="color:#999">ไม่มีของประดับ</p>';
  let hideRows = Object.keys(player.inventory).filter(k=>HIDES.some(h=>h.id===k) && player.inventory[k]>0).map(id=>{
    const it = itemById(id);
    return `<div class="inv-item"><span>${it.icon} ${it.name} x${player.inventory[id]}</span></div>`;
  }).join('') || '<p style="color:#999">ไม่มีหนังสัตว์ (ล่ามอนสเตอร์เพื่อเก็บ แล้วนำไปขายที่ร้านค้าหรือคนฟอกหนัง)</p>';

  openModal(`
    <h2>🎒 กระเป๋าของเจ้า</h2>
    <p><b>อาวุธที่สวม:</b> ${w.icon} ${w.name} (dmg ${w.dmg})</p>
    <p><b>เกราะที่สวม:</b> ${a.icon} ${a.name} (def ${a.def})</p>
    <p><b>ใบยันต์ที่สวม:</b> ${t ? `${t.icon} ${t.name} (${t.desc})` : 'ไม่มี — หาซื้อได้จากร้านค้าหรือปรมาจารย์'}</p>
    <p style="margin-top:6px;color:#ffd77a">💰 ${player.gold} ทอง</p>
    <hr style="margin:10px 0;border-color:rgba(255,255,255,0.1)">
    <h3 style="margin-bottom:6px;font-size:14px;color:#ccc">ยา</h3>${potRows}
    <h3 style="margin:10px 0 6px;font-size:14px;color:#ccc">ของประดับ</h3>${trinketRows}
    <h3 style="margin:10px 0 6px;font-size:14px;color:#ccc">หนังสัตว์</h3>${hideRows}
  `);
}
function usePotion(id){
  if (!player.inventory[id]) return;
  const it = itemById(id);
  player.inventory[id]--;
  player.hp = Math.min(player.maxhp, player.hp + it.heal);
  floatingTexts.push({x:player.x, y:player.y-20, text:'+'+it.heal, color:'#66ff88', life:0.8, vy:-30});
  Sound.heal();
  openInventory();
}
window.usePotion = usePotion;

document.getElementById('btn-inventory').addEventListener('click', openInventory);
document.getElementById('btn-quest').addEventListener('click', openQuestLog);
document.getElementById('btn-shop').addEventListener('click', () => { if (!document.getElementById('btn-shop').disabled) openShop(); });

function updateActionButtons(){
  const nearShop = dist(player.x,player.y, npcs[0].x, npcs[0].y) < 60;
  document.getElementById('btn-shop').disabled = !nearShop;
}

// ---------- Update loop ----------
function updatePlayer(dt){
  let dx=0, dy=0;
  if (keys['w']||keys['arrowup']) dy -= 1;
  if (keys['s']||keys['arrowdown']) dy += 1;
  if (keys['a']||keys['arrowleft']) dx -= 1;
  if (keys['d']||keys['arrowright']) dx += 1;
  const len = Math.hypot(dx,dy);
  let spd = player.speed * (player.mounted ? 1.8 : 1);
  if (player.dashTimer > 0){ spd *= 3.2; player.dashTimer -= dt; }
  if (len > 0){
    dx/=len; dy/=len;
    player.facing = dx >= 0 ? 1 : -1;
    player.x = clamp(player.x + dx*spd, 10, WORLD_W-10);
    player.y = clamp(player.y + dy*spd, 10, WORLD_H-10);
  }
  // regen
  player.mp = Math.min(player.maxmp, player.mp + dt*2.5);
  if (isSafeZone(zoneAt(player.x,player.y))) player.hp = Math.min(player.maxhp, player.hp + dt*4);
  player.invuln = Math.max(0, player.invuln - dt);

  // warrior battle-shout buff expiry
  if (player.buffUntil && gameTime > player.buffUntil){ player.buffDmgMult = 1; player.buffUntil = 0; }

  for (const k in player.cooldowns) player.cooldowns[k] = Math.max(0, player.cooldowns[k]-dt);

  updateActionButtons();

  // boss lair trigger
  const inBossZone = zoneAt(player.x,player.y) === 'bossLair';
  if (inBossZone && boss && !bossActive){
    bossActive = true;
    document.getElementById('boss-hud').classList.remove('hidden');
    document.getElementById('boss-name').textContent = '👑 ' + boss.name;
    Sound.bossRoar();
    toast('⚠ ราชันมังกรเพลิงตื่นแล้ว!', '#ff5555');
  }
  // fix: leaving the boss lair (without killing it) must also hide the bar,
  // otherwise it stays stuck on screen forever
  if (!inBossZone && bossActive){
    bossActive = false;
    document.getElementById('boss-hud').classList.add('hidden');
  }
  if (bossActive && boss){
    document.getElementById('boss-fill').style.width = Math.max(0,(boss.hp/boss.maxhp*100)) + '%';
  }
}

function updateMonsters(dt){
  for (const m of monsters){
    m.hitFlash = Math.max(0, m.hitFlash-dt);
    const d = dist(player.x,player.y,m.x,m.y);
    if (m.state === 'idle'){
      if (d < m.aggroRange) m.state = 'chase';
      else {
        // gentle wander
        m.x += Math.sin(gameTime*0.5+m.id)*0.15;
        m.y += Math.cos(gameTime*0.4+m.id)*0.15;
      }
    } else if (m.state === 'chase'){
      const homeD = dist(m.homeX,m.homeY,m.x,m.y);
      if (homeD > m.leashRange || d > m.aggroRange*2.2){ m.state='idle'; continue; }
      if (m.rootUntil && gameTime < m.rootUntil){ m.atkCd -= dt; continue; } // snared: can't move, but can still be hit
      if (d > (m.ranged ? 180 : 24)){
        const ang = Math.atan2(player.y-m.y, player.x-m.x);
        m.x += Math.cos(ang)*m.speed;
        m.y += Math.sin(ang)*m.speed;
      }
      m.atkCd -= dt; m.skillCd -= dt;
      if (m.ranged){
        if (m.skillCd <= 0 && d < 220){
          const ang = Math.atan2(player.y-m.y, player.x-m.x);
          projectiles.push({id:nextId(), x:m.x, y:m.y, vx:Math.cos(ang)*4.5, vy:Math.sin(ang)*4.5, dmg:m.dmg, life:2, from:'monster', color:'#88ff44', size:6});
          m.skillCd = rand(2,3.5);
        }
      } else if (d < 26 && m.atkCd <= 0){
        playerTakeDamage(m.dmg + rand(-2,2));
        m.atkCd = 1.0;
      }
    }
  }
}

function updateBoss(dt){
  if (!boss) return;
  boss.hitFlash = Math.max(0, boss.hitFlash-dt);
  if (!bossActive) return;
  const d = dist(player.x,player.y,boss.x,boss.y);
  if (d > 40){
    const ang = Math.atan2(player.y-boss.y, player.x-boss.x);
    boss.x += Math.cos(ang)*boss.speed;
    boss.y += Math.sin(ang)*boss.speed;
  }
  boss.atkCd -= dt; boss.skillCd -= dt;
  if (d < 50 && boss.atkCd <= 0){
    playerTakeDamage(boss.dmg);
    boss.atkCd = 1.1;
  }
  if (boss.skillCd <= 0){
    // fire breath: ring of projectiles (telegraphed)
    for (let i=0;i<10;i++){
      const ang = (Math.PI*2/10)*i;
      projectiles.push({id:nextId(), x:boss.x, y:boss.y, vx:Math.cos(ang)*3.6, vy:Math.sin(ang)*3.6, dmg:boss.dmg*0.7, life:2.2, from:'monster', color:'#ff5522', size:9});
    }
    Sound.bossRoar();
    boss.skillCd = rand(4,6);
  }
}

function updateProjectiles(dt){
  for (let i=projectiles.length-1;i>=0;i--){
    const p = projectiles[i];
    p.x += p.vx; p.y += p.vy; p.life -= dt;
    if (p.life <= 0){ projectiles.splice(i,1); continue; }
    if (p.from === 'player'){
      let hit = false;
      for (const m of monsters){
        if (dist(p.x,p.y,m.x,m.y) < m.size+p.size){ dealDamageToMonster(m, p.dmg, Math.random()<critChance(0.15)); hit=true; break; }
      }
      if (!hit && boss && dist(p.x,p.y,boss.x,boss.y) < boss.size+p.size){ damageBoss(p.dmg, Math.random()<critChance(0.15)); hit=true; }
      if (hit) projectiles.splice(i,1);
    } else {
      if (dist(p.x,p.y,player.x,player.y) < player.r+p.size){
        playerTakeDamage(p.dmg);
        projectiles.splice(i,1);
      }
    }
  }
}

function updateGroundItems(dt){
  for (let i=groundItems.length-1;i>=0;i--){
    const gi = groundItems[i];
    gi.life -= dt;
    if (gi.life <= 0){ groundItems.splice(i,1); continue; }
    if (dist(player.x,player.y,gi.x,gi.y) < player.r+14){
      if (gi.kind === 'gold'){
        const amt = Math.round(gi.amount * (1+talismanBonus('bonusGoldMult')));
        player.gold += amt; Sound.coin();
        floatingTexts.push({x:gi.x,y:gi.y-10,text:'+'+amt+'💰',color:'#ffd77a',life:0.7,vy:-25});
      }
      else { player.inventory[gi.itemId] = (player.inventory[gi.itemId]||0)+1; Sound.coin(); toast('เก็บได้: ' + itemById(gi.itemId).name, '#aad4ff'); }
      groundItems.splice(i,1);
    }
  }
}

function updateBots(dt){
  for (const b of bots){
    if (b.state === 'dead'){
      b.respawnT -= dt;
      if (b.respawnT <= 0){ b.hp = b.maxhp; b.state='wander'; const z=ZONES[choice(['village','plains','forest'])]; b.x=rand(z.x+30,z.x+z.w-30); b.y=rand(z.y+30,z.y+z.h-30); }
      continue;
    }
    b.wanderT -= dt;
    if (b.wanderT <= 0){ b.dir = rand(0,Math.PI*2); b.wanderT = rand(1.5,3.5); }
    b.x = clamp(b.x + Math.cos(b.dir)*b.speed, 10, WORLD_W-10);
    b.y = clamp(b.y + Math.sin(b.dir)*b.speed, 10, WORLD_H-10);

    // simulated PvP: occasionally two bots near each other "duel" (visual/text only)
    b.atkCd -= dt;
    if (b.atkCd <= 0){
      for (const ob of bots){
        if (ob === b || ob.state === 'dead') continue;
        if (dist(b.x,b.y,ob.x,ob.y) < 40 && Math.random() < 0.02){
          const dmg = randi(5,15);
          ob.hp -= dmg;
          floatingTexts.push({x:ob.x,y:ob.y-16,text:'-'+dmg,color:'#ff8888',life:0.6,vy:-20});
          b.atkCd = rand(1,2);
          if (ob.hp <= 0){
            ob.state='dead'; ob.respawnT = rand(15,30);
            toast(`${b.name} ปะทะ ${ob.name} (จำลอง PvP)`, '#ffaaaa');
          }
          break;
        }
      }
    }
  }
}

function updateFloatingTexts(dt){
  for (let i=floatingTexts.length-1;i>=0;i--){
    const f = floatingTexts[i];
    f.life -= dt; f.y += f.vy*dt;
    if (f.life <= 0) floatingTexts.splice(i,1);
  }
}

function updateHUD(){
  document.getElementById('hp-fill').style.width = clamp(player.hp/player.maxhp*100,0,100)+'%';
  document.getElementById('mp-fill').style.width = clamp(player.mp/player.maxmp*100,0,100)+'%';
  document.getElementById('xp-fill').style.width = clamp(player.exp/player.expNext*100,0,100)+'%';
  document.getElementById('hp-text').textContent = `${Math.ceil(player.hp)}/${player.maxhp}`;
  document.getElementById('mp-text').textContent = `${Math.ceil(player.mp)}/${player.maxmp}`;
  document.getElementById('xp-text').textContent = `${player.exp}/${player.expNext}`;
  document.getElementById('gold-badge').textContent = '💰 ' + player.gold;

  if (player.class){
    const cd = CLASS_DATA[player.class];
    for (let slot=1; slot<=4; slot++){
      const sk = cd.skills[slot];
      const veil = document.getElementById('cd-slot' + slot);
      const pct = (player.cooldowns[sk.id]||0) / sk.cd;
      veil.style.transform = `scaleY(${clamp(pct,0,1)})`;
    }
  }
  const mountVeil = document.getElementById('cd-mount');
  mountVeil.style.transform = `scaleY(${clamp((player.cooldowns['mount']||0)/MOUNT_SKILL.cd,0,1)})`;

  const ultVeil = document.getElementById('cd-ultimate');
  if (player.class && player.hasUltimate){
    const ult = ULTIMATE_SKILLS[player.class];
    ultVeil.style.transform = `scaleY(${clamp((player.cooldowns['ultimate']||0)/ult.cd,0,1)})`;
  } else {
    ultVeil.style.transform = 'scaleY(1)';
  }
}

function update(dt){
  gameTime += dt;
  updatePlayer(dt);
  updateMonsters(dt);
  updateBoss(dt);
  updateProjectiles(dt);
  updateGroundItems(dt);
  updateBots(dt);
  updateFloatingTexts(dt);
  updateParticles(dt);
  updateTraps(dt);
  updateHUD();
  camera.x = clamp(player.x - VIEW_W/2, 0, WORLD_W - VIEW_W);
  camera.y = clamp(player.y - VIEW_H/2, 0, WORLD_H - VIEW_H);
}

// ---------- Rendering ----------
function drawDecor(d){
  const sx = d.x - camera.x, sy = d.y - camera.y;
  if (sx < -40 || sx > VIEW_W+40 || sy < -40 || sy > VIEW_H+40) return;
  ctx.save(); ctx.translate(sx,sy); ctx.scale(d.scale,d.scale);
  if (d.kind==='tree'){
    ctx.fillStyle='#3a2a1a'; ctx.fillRect(-3,0,6,14);
    ctx.fillStyle='#2a5a2a'; ctx.beginPath(); ctx.arc(0,-8,14,0,7); ctx.fill();
  } else if (d.kind==='rock'){
    ctx.fillStyle='#6a6a6a'; ctx.beginPath(); ctx.ellipse(0,0,12,8,0,0,7); ctx.fill();
  } else if (d.kind==='gem'){
    ctx.fillStyle='#66ddff'; ctx.beginPath(); ctx.moveTo(0,-8); ctx.lineTo(6,0); ctx.lineTo(0,8); ctx.lineTo(-6,0); ctx.closePath(); ctx.fill();
  } else if (d.kind==='flower'){
    ctx.fillStyle='#ff88bb';
    for (let i=0;i<5;i++){ const a=i*Math.PI*2/5; ctx.beginPath(); ctx.arc(Math.cos(a)*4,Math.sin(a)*4,3,0,7); ctx.fill(); }
    ctx.fillStyle='#ffdd44'; ctx.beginPath(); ctx.arc(0,0,2.5,0,7); ctx.fill();
  } else if (d.kind==='mushroom'){
    ctx.fillStyle='#eee'; ctx.fillRect(-2,0,4,6);
    ctx.fillStyle='#cc3333'; ctx.beginPath(); ctx.arc(0,-2,7,Math.PI,0); ctx.fill();
  } else if (d.kind==='crystal'){
    ctx.fillStyle='#aa66ff'; ctx.beginPath(); ctx.moveTo(0,-12); ctx.lineTo(5,0); ctx.lineTo(0,4); ctx.lineTo(-5,0); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

function drawEntity(name, x, y, size, color, hp, maxhp, hitFlash, extra){
  const sx = x - camera.x, sy = y - camera.y;
  ctx.save();
  ctx.translate(sx,sy);
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(0,size*0.7,size*0.8,size*0.3,0,0,7); ctx.fill();
  // body
  ctx.fillStyle = hitFlash>0 ? '#ffffff' : color;
  ctx.beginPath(); ctx.arc(0,0,size,0,7); ctx.fill();
  ctx.strokeStyle='rgba(0,0,0,0.4)'; ctx.lineWidth=1.5; ctx.stroke();
  if (extra) extra();
  ctx.restore();
  // name + hp bar
  if (hp !== undefined){
    ctx.fillStyle='rgba(0,0,0,0.55)';
    ctx.fillRect(sx-size, sy-size-16, size*2, 5);
    ctx.fillStyle = hp/maxhp>0.5 ? '#4ade80' : hp/maxhp>0.2 ? '#facc15' : '#ef4444';
    ctx.fillRect(sx-size, sy-size-16, size*2*clamp(hp/maxhp,0,1), 5);
  }
  ctx.fillStyle='#fff'; ctx.font='11px sans-serif'; ctx.textAlign='center';
  ctx.fillText(name, sx, sy - size - 20);
}

function drawWorld(){
  // zone backgrounds
  for (const key in ZONES){
    const z = ZONES[key];
    const sx = z.x-camera.x, sy = z.y-camera.y;
    if (sx+z.w < 0 || sx > VIEW_W || sy+z.h < 0 || sy > VIEW_H) continue;
    ctx.fillStyle = z.color;
    ctx.fillRect(sx, sy, z.w, z.h);
  }
  // subtle grid
  ctx.strokeStyle = 'rgba(255,255,255,0.03)';
  for (let gx = -(camera.x%60); gx<VIEW_W; gx+=60){ ctx.beginPath(); ctx.moveTo(gx,0); ctx.lineTo(gx,VIEW_H); ctx.stroke(); }
  for (let gy = -(camera.y%60); gy<VIEW_H; gy+=60){ ctx.beginPath(); ctx.moveTo(0,gy); ctx.lineTo(VIEW_W,gy); ctx.stroke(); }

  for (const d of decorations) drawDecor(d);

  // zone labels (top of each zone, drawn once near their origin)
  ctx.font = 'bold 14px sans-serif'; ctx.textAlign='left';
  for (const key in ZONES){
    const z = ZONES[key];
    const sx = z.x-camera.x+10, sy = z.y-camera.y+20;
    if (sx > -100 && sx < VIEW_W && sy > -20 && sy < VIEW_H+20){
      ctx.fillStyle='rgba(255,255,255,0.5)';
      ctx.fillText(z.name, sx, sy);
    }
  }
}

function drawNpcs(){
  for (const n of npcs){
    drawEntity(n.name, n.x, n.y, n.r, n.color, undefined, undefined, 0, () => {
      ctx.font='16px sans-serif'; ctx.textAlign='center'; ctx.fillText(n.icon,0,5);
    });
  }
}

function drawBots(){
  for (const b of bots){
    if (b.state==='dead') continue;
    drawEntity(b.name, b.x, b.y, 13, b.color, b.hp, b.maxhp, 0, () => {
      if (b.mounted){ ctx.fillStyle='#7a4a2a'; ctx.fillRect(-16,6,32,7); }
    });
  }
}

function drawMonsters(){
  for (const m of monsters){
    drawEntity(m.name, m.x, m.y, m.size, m.color, m.hp, m.maxhp, m.hitFlash);
  }
  if (boss){
    drawEntity('👑 '+boss.name, boss.x, boss.y, boss.size, boss.color, boss.hp, boss.maxhp, boss.hitFlash, () => {
      ctx.fillStyle='#ffdd00';
      ctx.beginPath(); ctx.moveTo(-10,-boss.size-4); ctx.lineTo(0,-boss.size-16); ctx.lineTo(10,-boss.size-4); ctx.fill();
    });
  }
}

function drawProjectiles(){
  for (const p of projectiles){
    const sx = p.x-camera.x, sy = p.y-camera.y;
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(sx,sy,p.size,0,7); ctx.fill();
  }
}

function drawGroundItems(){
  for (const gi of groundItems){
    const sx = gi.x-camera.x, sy = gi.y-camera.y;
    const bob = Math.sin(gameTime*4 + gi.id) * 3;
    ctx.font='16px sans-serif'; ctx.textAlign='center';
    ctx.fillText(gi.kind==='gold' ? '💰' : itemById(gi.itemId).icon, sx, sy+bob);
  }
}

function drawPlayer(){
  const sx = player.x-camera.x, sy = player.y-camera.y;
  ctx.save(); ctx.translate(sx,sy);
  ctx.fillStyle='rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(0,player.r*0.8,player.r*0.9,player.r*0.35,0,0,7); ctx.fill();
  if (player.mounted){ ctx.fillStyle='#7a4a2a'; ctx.fillRect(-20,8,40,9); ctx.fillStyle='#5a3a1a'; ctx.fillRect(-20,15,6,8); ctx.fillRect(14,15,6,8); }
  ctx.fillStyle = player.invuln>0 ? '#ffaaaa' : '#4a90e2';
  ctx.beginPath(); ctx.arc(0,0,player.r,0,7); ctx.fill();
  ctx.strokeStyle='#fff'; ctx.lineWidth=2; ctx.stroke();
  // weapon indicator
  ctx.font='14px sans-serif'; ctx.textAlign='center';
  ctx.fillText(itemById(player.weapon).icon, player.facing*14, -2);
  ctx.restore();

  ctx.fillStyle='#fff'; ctx.font='bold 12px sans-serif'; ctx.textAlign='center';
  ctx.fillText('เจ้า (Lv.'+player.level+')', sx, sy-player.r-14);

  if (targetMonster){
    const tx = targetMonster.x-camera.x, ty = targetMonster.y-camera.y;
    ctx.strokeStyle='#ff4444'; ctx.lineWidth=2;
    ctx.beginPath(); ctx.arc(tx,ty,targetMonster.size+6,0,7); ctx.stroke();
  }
}

function drawAimReticle(){
  if (gameState !== 'playing' || !player.class) return;
  if (player.class !== 'mage' && player.class !== 'archer') return;
  const sx = player.x-camera.x, sy = player.y-camera.y;
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6,6]);
  ctx.beginPath(); ctx.moveTo(sx,sy); ctx.lineTo(mouse.x, mouse.y); ctx.stroke();
  ctx.setLineDash([]);
  const readyToFire = player.class && CLASS_DATA[player.class].skills[1] &&
    player.unlockedSkills[CLASS_DATA[player.class].skills[1].id] &&
    (player.cooldowns[CLASS_DATA[player.class].skills[1].id]||0) <= 0;
  ctx.strokeStyle = readyToFire ? 'rgba(255,255,255,0.85)' : 'rgba(255,90,90,0.7)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(mouse.x, mouse.y, 9, 0, 7); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(mouse.x-14, mouse.y); ctx.lineTo(mouse.x-5, mouse.y);
  ctx.moveTo(mouse.x+5, mouse.y); ctx.lineTo(mouse.x+14, mouse.y);
  ctx.moveTo(mouse.x, mouse.y-14); ctx.lineTo(mouse.x, mouse.y-5);
  ctx.moveTo(mouse.x, mouse.y+5); ctx.lineTo(mouse.x, mouse.y+14);
  ctx.stroke();
  ctx.restore();
}

function drawFloatingTexts(){
  for (const f of floatingTexts){
    const sx = f.x-camera.x, sy = f.y-camera.y;
    ctx.globalAlpha = clamp(f.life/0.7,0,1);
    ctx.fillStyle = f.color; ctx.font='bold 13px sans-serif'; ctx.textAlign='center';
    ctx.fillText(f.text, sx, sy);
    ctx.globalAlpha = 1;
  }
}

function drawMinimap(){
  mctx.clearRect(0,0,150,150);
  mctx.fillStyle='rgba(0,0,0,0.3)'; mctx.fillRect(0,0,150,150);
  const scale = 150/WORLD_W, scaleY = 150/WORLD_H;
  for (const key in ZONES){
    const z = ZONES[key];
    mctx.fillStyle = z.color; mctx.globalAlpha=0.7;
    mctx.fillRect(z.x*scale, z.y*scaleY, z.w*scale, z.h*scaleY);
  }
  mctx.globalAlpha=1;
  for (const m of monsters){ mctx.fillStyle='#ff6666'; mctx.fillRect(m.x*scale-1,m.y*scaleY-1,2,2); }
  if (boss){ mctx.fillStyle='#ffdd00'; mctx.fillRect(boss.x*scale-2,boss.y*scaleY-2,4,4); }
  for (const b of bots){ if (b.state!=='dead'){ mctx.fillStyle='#88ccff'; mctx.fillRect(b.x*scale-1,b.y*scaleY-1,2,2); } }
  mctx.fillStyle='#ffffff';
  mctx.beginPath(); mctx.arc(player.x*scale, player.y*scaleY, 3, 0, 7); mctx.fill();
  mctx.strokeStyle='rgba(255,255,255,0.4)'; mctx.strokeRect(camera.x*scale, camera.y*scaleY, VIEW_W*scale, VIEW_H*scaleY);
}

function render(){
  ctx.clearRect(0,0,VIEW_W,VIEW_H);
  drawWorld();
  drawTraps();
  drawGroundItems();
  drawNpcs();
  drawBots();
  drawMonsters();
  drawProjectiles();
  drawParticles();
  drawPlayer();
  drawAimReticle();
  drawFloatingTexts();
  drawMinimap();
}

// ---------- Main loop ----------
function loop(ts){
  if (!lastTs) lastTs = ts;
  const dt = Math.min(0.05, (ts-lastTs)/1000);
  lastTs = ts;
  if (gameState === 'playing') update(dt);
  render();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------- Title / class-select / death screen wiring ----------
document.getElementById('btn-start-game').addEventListener('click', () => {
  document.getElementById('screen-title').classList.add('hidden');
  document.getElementById('screen-classselect').classList.remove('hidden');
  renderClassCards();
});

function renderClassCards(){
  const box = document.getElementById('class-cards');
  box.innerHTML = Object.keys(CLASS_DATA).map(key => {
    const c = CLASS_DATA[key];
    const skillList = [1,2,3,4].map(s => `${c.skills[s].icon} ${c.skills[s].name} (Lv.${c.skills[s].unlockLv})`).join('<br>');
    return `<div class="class-card" onclick="chooseClass('${key}')">
      <div class="cls-icon">${c.icon}</div>
      <h3>${c.name}</h3>
      <p>${c.desc}</p>
      <div class="cls-stats">
        <div><span>HP</span><span>${c.baseHp}</span></div>
        <div><span>MP</span><span>${c.baseMp}</span></div>
      </div>
      <div class="cls-skills">${skillList}</div>
    </div>`;
  }).join('');
}
function chooseClass(key){
  setClass(key);
  document.getElementById('screen-classselect').classList.add('hidden');
  gameState = 'playing';
  toast(`เริ่มผจญภัยในฐานะ${CLASS_DATA[key].name}! เดินด้วย WASD`, '#aad4ff');
}
window.chooseClass = chooseClass;

document.getElementById('btn-respawn').addEventListener('click', respawnPlayer);

// ---------- Skill bar button clicks (fixes old "click skill does nothing" bug) ----------
document.querySelectorAll('.skill-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const slot = btn.dataset.slot;
    tryUseSkillSlot((slot === 'mount' || slot === 'ultimate') ? slot : Number(slot));
  });
});
