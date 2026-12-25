const L=require('/home/user/jizhang/logic.js'),A=require('assert');
const now=new Date(2026,11,24,12,30),ctx={now,places:['老王牛肉麵','阿明早餐店']};
const q=t=>{const r=L.parseQuick(t,ctx);return [r.d.slice(5),r.cat,r.place,r.note,r.amt].join('|')};
const T=[['午餐 便當 120','12-24|lunch||便當|120'],['便當120','12-24|lunch||便當|120'],['昨天晚餐 火鍋 680 在海底撈','12-23|dinner|海底撈|火鍋|680'],['在全家買咖啡 45','12-24|drink|全家|咖啡|45'],
['7-11 茶葉蛋 13','12-24|lunch|7-11|茶葉蛋|13'],['捷運 $25','12-24|transit||捷運|25'],['12/20 房租 12,000元','12-20|home||房租|12000'],['老王牛肉麵 180','12-24|lunch|老王牛肉麵||180'],
['午餐','12-24|lunch|||'],['85度C 蛋糕 ６５','12-24|drink|85度C|蛋糕|65'],['昨晚 滷味 150','12-23|dinner||滷味|150'],['12/30 鞋子 990','12-30|shop||鞋子|990'],['日用品 衛生紙 199','12-24|daily||衛生紙|199'],['120 午餐','12-24|lunch|||120'],['前天 買了 書 350','12-22|other||書|350']];
for(const [i,e] of T){const g=q(i);console.log(g===e?'ok  ':'DIFF',i,'=>',g,g===e?'':' want '+e)}
A.equal(L.parseQuick('12/30 鞋子 990',ctx).d,'2025-12-30');
// 日期
for(const [i,e] of [['20261224','2026-12-24'],['115/12/24','2026-12-24'],['1151224','2026-12-24'],['2026-1-5 12:00','2026-01-05'],['2026/02/30',''],['x','']])A.equal(L.readDay(i),e,i);
// M/D
const md=`\uFEFF表頭=M|載具名稱|載具號碼|發票日期|商店統編|商店店名|發票號碼|總金額|發票狀態|\r\n明細=D|發票號碼|小計|品項名稱|\r\nM|手機條碼|/ABC+123|20261224|97162640|統一超商股份有限公司台北分公司|ZZ00000050|97|開立|\r\nD|ZZ00000050|42.00|拿鐵熱咖啡(中)|\r\nD|ZZ00000050|65.00|鮪魚\n飯糰, 大|\r\nD|ZZ00000050|-10.00|折扣|\r\nM|手機條碼|/ABC+123|20261223|1|好店|ZZ00000051|50|作廢|\r\nD|ZZ00000051|50|茶|\r\n捐贈或作廢之發票，不提供對獎`;
let r=L.parseInvoices(md);console.log(JSON.stringify(r));A.equal(r.list.length,1);A.equal(r.voided,1);A.equal(r.list[0].amt,97);A.equal(r.list[0].items.length,3);A.equal(r.list[0].items[1].n,'鮪魚 飯糰, 大');
// table
const tb=`載具自訂名稱,發票日期,發票號碼,發票金額,發票狀態,折讓,賣方統一編號,賣方名稱,賣方地址,買方統編,消費明細_數量,消費明細_單價,消費明細_金額,消費明細_品名
手機條碼,20261220,AB12345678,"1,150",開立,否,123,全聯實業股份有限公司,台北,,1,1000,1000,衛生紙
手機條碼,20261220,AB12345678,"1,150",開立,否,123,全聯實業股份有限公司,台北,,1,150,150,洗衣精,大瓶
手機條碼,20261221,AB12345679,80,作廢,否,123,x,台北,,1,80,80,y
說明：以上資料僅供參考`;
r=L.parseInvoices(tb);console.log(JSON.stringify(r));A.equal(r.list[0].amt,1150);A.equal(r.list[0].items[1].n,'洗衣精,大瓶');A.equal(r.voided,1);
r=L.parseInvoices('發票日期,發票號碼,發票金額,賣方名稱,品名\n2026/12/20,AB12345678,30,好店,a\n2026/12/20,AB12345678,45,好店,b');A.equal(r.list[0].amt,75);
A.equal(L.parseInvoices('hello,world\n1,2'),null);
// big5
const big=Buffer.from([0xa4,0xa4,0xa4,0xe5]);A.equal(L.decode(big),'中文');
// dup
const E=(id,d,amt,cat,place,inv,x)=>({id,d,amt,cat,place,note:'',inv:inv||'',...x});
let D=l=>L.findDupes(l).map(p=>p.keep.id+'<'+p.drop.id).join();
A.equal(D([E('m','2026-12-24',97,'lunch','7-11'),E('i','2026-12-24',97,'food','統一超商股份有限公司','ZZ00000050')]),'m<i');
A.equal(D([E('m','2026-12-23',97,'lunch',''),E('i','2026-12-24',97,'food','x','ZZ00000050')]),'m<i');
A.equal(D([E('m','2026-12-22',97,'lunch',''),E('i','2026-12-24',97,'food','x','ZZ00000050')]),'');
A.equal(D([E('i','2026-12-24',35,'drink','x','AA00000001'),E('j','2026-12-24',35,'drink','x','AA00000002')]),'');
A.equal(D([E('m','2026-12-24',35,'drink',''),E('i','2026-12-24',35,'drink','x','AA00000001'),E('j','2026-12-24',35,'drink','x','AA00000002')]).split(',').length,1);
A.equal(D([E('m','2026-12-24',35,'drink','',0,{ok:['i']}),E('i','2026-12-24',35,'drink','x','AA00000001')]),'');
A.equal(D([E('a','2026-12-24',25,'transit',''),E('b','2026-12-24',25,'transit','')]),'');
A.equal(D([E('a','2026-12-24',120,'lunch','',0,{c:1}),E('b','2026-12-24',120,'lunch','',0,{c:2})]),'a<b');
// guess
console.log(L.guessInvoice({shop:'統一超商股份有限公司',items:[{n:'拿鐵熱咖啡(中)',a:42},{n:'飯糰',a:55}]},{}),L.guessInvoice({shop:'全聯實業',items:[{n:'雞蛋',a:90}]},{}),L.guessInvoice({shop:'好好股份有限公司',items:[{n:'x',a:9}]},{'好好':'fun'}));
// stats
const S=L.stats([E('a','2026-12-21',100,'lunch'),E('b','2026-12-24',50,'dinner'),E('c','2026-12-14',30,'lunch'),E('d','2026-12-18',999,'shop')],'week',0,'2026-12-24');
console.log(S.a,S.b,S.past,S.sum,S.prevSum,S.missed,S.avg,S.cats);A.equal(S.a,'2026-12-21');A.equal(S.prevSum,30);A.equal(S.missed,8);
const M=L.stats([E('a','2026-02-28',100,'lunch'),E('c','2026-01-31',30,'lunch')],'month',-1,'2026-03-31');A.equal(M.days.length,28);A.equal(M.prevSum,30);
console.log('all asserts ok');
