const B=JSON.parse(require('fs').readFileSync('/tmp/boot.json','utf8').split('\n').find(l=>l.startsWith('{')));
const {spawn}=require('child_process'),{once}=require('events'),rl=require('readline');
const {chromium}=require(B.playwright+'/index.js');
(async()=>{
 const sv=spawn(B.command,['serve','/home/user/jizhang','--shell-dir',B.shellDir,'--runtime-dir',B.runtimeDir,'--caps',process.env.CAPS],{stdio:['ignore','pipe','inherit']});
 try{
  const [line]=await Promise.race([once(rl.createInterface({input:sv.stdout}),'line'),once(sv,'exit').then(()=>[''])]);
  if(!line)throw 'no serve'; const r=JSON.parse(line);
  const br=await chromium.connectOverCDP(r.cdp),p=await br.contexts()[0].newPage(),errs=[];
  p.on('pageerror',e=>errs.push(String(e.stack).slice(0,400)));p.on('console',m=>m.type()==='error'&&!/Unrecognized Content|ERR_TUNNEL/.test(m.text())&&errs.push(m.text().slice(0,300)));
  await p.setViewportSize({width:390,height:650});
  const open=async()=>{await p.goto(r.shellUrl);for(let i=0;i<60;i++){const f=p.frames().find(f=>f.url().startsWith(r.contentOrigin+'/_f/'));if(f){try{const t=await f.locator('#ask').innerText({timeout:500});if(!/正在/.test(t))return f}catch{}}await p.waitForTimeout(300)}throw 'not ready'};
  let f=await open();console.log('ask:',await f.locator('#ask').innerText());
  for(const t of['午餐 便當 120','昨天 晚餐 火鍋 680 在海底撈','11/20 房租 9000']){await f.fill('#quick',t);await f.click('#say .solid');await p.waitForTimeout(500);console.log('toast:',await f.locator('#toast-t').innerText())}
  await p.screenshot({path:'/home/user/test/shots/real-1.png'});
  await f.locator('[data-edit]').first().click();await f.fill('#f-amt','135');await p.waitForTimeout(300);await p.screenshot({path:'/home/user/test/shots/real-e1.png'});await f.click('#f-save');await p.waitForTimeout(900);console.log('edited:',await f.locator('#today-sum').innerText(),await f.locator('#toast-t').innerText(),'open',await f.locator('#sheet').evaluate(e=>e.open));await p.screenshot({path:'/home/user/test/shots/real-e2.png'});
  await f.click('#open-set');await f.fill('#st-total','20000');await f.click('#setd [data-close]');await p.waitForTimeout(700);console.log('budget',(await f.locator('#budget').innerText()).replace(/\s+/g,' '));
  await f.click('#open-set');await f.click('[data-newfixed]');await f.click('[data-kind=in]');await f.fill('#f-amt','52000');await f.selectOption('#f-day',String(new Date().getDate()));await f.click('#f-save');await p.waitForTimeout(1200);console.log('fixed',await f.locator('#toast-t').innerText());await f.click('#setd [data-close]');
  await f.click('#add');await f.fill('#f-amt','50');await f.fill('#f-note','美式');await f.check('#f-fav');await f.click('#f-save');await p.waitForTimeout(700);
  f=await open();await p.waitForTimeout(1200);console.log('reload:',await f.locator('#today-sum').innerText(),(await f.locator('#budget').innerText()).replace(/\s+/g,' '),'| favs',await f.locator('[data-fav]').allInnerTexts(),'| incomes',await f.locator('.tag.inc').count());
  await f.click('[data-fav]');await p.waitForTimeout(600);console.log('tap:',await f.locator('#toast-t').innerText(),await f.locator('#today-sum').innerText());
  await f.click('#open-set');await f.locator('[data-unfav]').first().click();await p.waitForTimeout(700);await f.fill('#st-total','');await f.click('#setd [data-close]');await p.waitForTimeout(600);
  f=await open();await p.waitForTimeout(1200);console.log('cleared:',(await f.locator('#budget').innerText()),'favs',await f.locator('[data-fav]').count(),'incomes',await f.locator('.tag.inc').count());
  console.log('errors',errs);
 }catch(e){console.log('FAIL',String(e.stack||e).slice(0,900))}finally{sv.kill('SIGTERM');await Promise.race([once(sv,'exit'),new Promise(r=>setTimeout(r,8000))]);process.exit()}
})();
