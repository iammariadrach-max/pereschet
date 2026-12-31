const vm = require('node:vm');
const fs = require('node:fs');
const assert = require('node:assert/strict');

const html = fs.readFileSync('dist/standalone/DEMO.html', 'utf8');
assert.doesNotMatch(html, /__ICON__/);
const script = new vm.Script(html.split('<script>')[1].split('</script>')[0]);
const storage = new Map();
const localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
};

function openPage(store = localStorage, cards = []) {
  const element = (tag) => ({
    tag, style:{}, clientWidth:390, children:tag==='#cards'?cards:[],
    append(...nodes){ this.children.push(...nodes); },
    replaceChildren(){ this.children.length=0; }
  });
  const elements = {}, replies = [], window = {};
  const document = {querySelector: sel => elements[sel] ??= element(sel), createElement: element};
  const frame = document.querySelector('iframe');
  frame.parentElement = element();
  frame.contentWindow = {postMessage: m => replies.push(m.pluginMessage)};
  script.runInNewContext({window, document, localStorage: store});
  assert.ok(frame.srcdoc.includes('data:image/svg+xml'));
  return message => {
    window.onmessage({data:{pluginMessage:{session:'abc', ...message}}, source:frame.contentWindow});
    return replies.pop();
  };
}

const cards = [];
const send = openPage(localStorage,cards);
const {frames,revision} = send({type:'refresh'});
assert.equal(frames.length,3);
assert.equal(cards.length,3);
for (const [i,f] of frames.entries()) {
  const [header,title,hero,details,action] = cards[i].children[0].children;
  assert.equal(header.children[0].textContent,'Переводы');
  assert.equal(f.name,['Переводы · Ввод','Переводы · Подтверждение','Переводы · Чек'][i]);
  assert.ok(f.title && f.action);
  assert.equal(title.textContent,f.title);
  assert.equal(action.textContent,f.action);
  assert.equal(header.children[1].children[0].textContent,'Шаг '+(i+1)+' из 3');
  for (const [j,line] of [hero,...details.children].entries()) {
    assert.equal(line.children[0].textContent,f.amounts[j].label);
    assert.equal(line.children[1].textContent,f.amounts[j].raw);
  }
}
const roles = ['amount','balance','fee','ignore','amount','fee','debit','remaining','amount','fee','debit','remaining'];
const fields = frames.flatMap(f => f.amounts.map(a => ({
  key: JSON.stringify([f.id,a.layerId,a.start,a.end]), role: roles.shift()
})));
const request = {amount:2500000,balance:5000000,fee:{kind:'percent',value:100}};
const plan = {fields,sourceId:fields[0].key,balanceId:'',request};
const apply = {type:'apply',revision,plan,requestId:1};
assert.equal(send({...apply,confirmed:false}),undefined);
assert.equal(send({...apply,confirmed:true}).changes,10);
for (const target of ['originals','copies','return']) {
  assert.equal(send({type:'resultView',target,revision}).target,target);
}

const history = {type:'history',revision,action:'open',token:'test'};
const {snapshot} = send(history);
const entry = {
  id:'1'.repeat(32), checkedAt:Date.now(), version:1, snapshot,
  roles:fields.map(f=>f.role), source:0, balanceSource:1, request,
  result:{amount:2500000,fee:25000,debit:2525000,remaining:2475000,shortfall:0,status:'ok'}
};
const put = {...history,action:'put',row:{entry,pending:false}};
assert.equal(send(put).rows.length,1);
assert.equal(send(put).rows.length,1);
assert.equal(openPage()(history).rows[0].entry.result.remaining,2475000);
assert.equal(openPage({getItem:()=>'{',setItem(){throw Error()}})(put).error,'storage');
console.log('Demo checks passed: confirmation, 10 edits, view switching and history after reload.');
