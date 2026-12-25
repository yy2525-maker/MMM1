const L=require('/home/user/jizhang/logic.js'),A=require('assert');
const T='2026-12-24',E=(d,amt,cat,o)=>({id:Math.random()+'',d,amt,cat,note:'',place:'',...o});
// 固定
const f={id:'r',amt:9000,cat:'home',note:'房租',day:31,from:'2026-11'};
A.deepEqual(L.dueFixed([f],{},T).map(e=>[e.id,e.d]),[['fx-r-2026-11','2026-11-30']]);
A.deepEqual(L.dueFixed([f],{'2026-11':{'fx-r-2026-11':{x:1}}},T),[]);
A.equal(L.pendingFixed([f],{},T)[0].d,'2026-12-31');A.equal(L.firstMonth(5,T),'2027-01');A.equal(L.firstMonth(24,T),'2026-12');
A.equal(L.nextFixed({...f,day:5,from:'2027-01'},{},T),'2027-01-05');A.equal(L.nextFixed({...f,day:24,from:'2026-12'},{'2026-12':{'fx-r-2026-12':{}}},T),'2027-01-24');A.equal(L.dayIn('2028-02',31),'2028-02-29');
A.equal(L.dueFixed([{...f,from:'2020-01'}],{},T).length,11);
// 預算
let b=L.budget({total:30000,by:[{c:'drink',amt:100},{c:'shop',amt:500}]},[E('2026-12-01',20000,'home'),E('2026-12-02',85,'drink'),E('2026-11-02',999,'drink'),E('2026-12-03',50000,'salary')],[E('2026-12-28',499,'home')],T);
A.equal(b.total.left,30000-20085-499);A.equal(b.days,8);A.equal(b.perDay,Math.floor(9416/8));A.equal(b.total.level,'');A.equal(b.cats[0].level,'near');A.equal(b.cats[1].level,'');
A.equal(L.budget(undefined,[],[],T).total,null);
// 常買
const l=[1,2,3].map(i=>E('2026-12-0'+i,45,'breakfast',{note:'蛋餅'}));
A.equal(L.frequent(l,[],[],T)[0].n,3);A.equal(L.frequent(l.slice(1),[],[],T).length,0);A.equal(L.frequent(l,[],[L.favKey(l[0])],T).length,0);A.equal(L.frequent(l,[{note:'蛋餅',place:'',cat:'breakfast',amt:45}],[],T).length,1);
// 存下
const s=L.savings([E('2026-12-05',50000,'salary'),E('2026-12-06',12000,'home'),E('2026-10-06',300,'shop')],T);A.deepEqual(s.map(x=>[x.m,x.save,x.any]),[['2026-12',38000,true],['2026-11',0,false],['2026-10',-300,true]]);
// 搜尋
const D=[E('2026-11-20',60,'drink',{place:'路易莎',note:'拿鐵'}),E('2026-12-20',600,'shop',{note:'鞋'}),E('2025-11-02',60,'drink',{place:'星巴克'})],q=t=>L.search(D,t,id=>({drink:'飲料點心',shop:'購物'}[id])).length;
A.equal(q('11月'),2);A.equal(q('2026/11'),1);A.equal(q('11月 路易莎'),1);A.equal(q('60'),2);A.equal(q('購物'),1);A.equal(q('12/20'),1);A.equal(q('$600'),1);A.equal(q('拿鐵 星巴克'),0);
// 收入詞
const p=t=>L.parseQuick(t,{now:new Date(2026,11,24,12),cats:[...L.CATS,...L.INCOME]});A.equal(p('薪水 50000').cat,'salary');A.equal(p('年終 80000').cat,'bonus');A.equal(p('便當 100').cat,'lunch');
// 固定支出和發票
A.equal(L.findDupes([E('2026-12-05',499,'home',{fx:'r'}),E('2026-12-08',499,'home',{inv:'AA00000001'})]).length,1);A.equal(L.findDupes([E('2026-12-05',499,'home'),E('2026-12-08',499,'home',{inv:'AA00000001'})]).length,0);
// 狀態
const st=L.status({'2026-12':{a:E('2026-12-10',7000,'shop'),b:E(T,1500,'lunch')}},{cats:[],budget:{total:10000,by:[]}},T,19);A.deepEqual(st.missing,['早餐','晚餐']);A.equal(st.budget[0].level,'near');
console.log('logic2 ok');
