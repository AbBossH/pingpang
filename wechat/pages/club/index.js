const api = require('../../api');
const theme = require('../../theme');
const labels = {login:'登录',register:'注册',profile:'保存昵称',logout:'退出登录',publish:'发布赛事',pair:'安排对阵',join:'我要报名',approve:'通过申请',reject:'退回申请',reapply:'提交注册资料',reviewStatus:'查看注册进度',leave:'退赛',accept:'接受',decline:'拒绝',report:'报比分',confirm:'确认计分',dispute:'提出异议',resolve:'核实并计分',void:'作废比赛',correct:'更正赛果'};
const states = {invited:'待接受',scheduled:'待比赛',reported:'待确认',disputed:'有异议',confirmed:'已计分',void:'已作废'};
const reviewLabels = {incomplete:'待补充资料', pending:'等待管理员审核', rejected:'申请已退回', approved:'审核已通过'};
const pad = n => String(n).padStart(2,'0');
function stamp(value) {
  const d = new Date(value);
  return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+' '+pad(d.getHours())+':'+pad(d.getMinutes());
}
function decorate(m,me) {
  const mine = me && [m.a,m.b].includes(me.id);
  const admin = me && me.admin;
  const actions = [];
  if (admin && m.event_id) {
    if (m.status==='scheduled') actions.push('report');
    if (m.status==='reported') actions.push('confirm');
    if (m.status==='confirmed') actions.push('correct');
  }
  const delta = mine && m.status==='confirmed' ? (me.id===m.a ? m.a_delta : m.b_delta) : null;
  return {...m,mine:!!mine,actions,state:states[m.status],when:stamp(m.starts_at),
    score:(m.games || []).map(g=>g.join('-')).join(', '),
    delta:delta===null?'':'积分变化 '+(delta>=0?'+':'')+delta};
}
const field = (key,label,kind='text',value='') => ({key,label,kind,value});
const select = (key,label,options) => ({key,label,options,value:''});
async function applicationFields(player = {}) {
  const levels = (await api('starting-levels')).map(level => ({id:level.points,nickname:level.points+' · '+level.label}));
  const tier = select('initial_rating','初始积分档',levels);
  const selected = levels.find(level => level.id === player.initial_rating);
  if (selected) { tier.value=selected.id; tier.display=selected.nickname; }
  return [field('real_name','真实姓名（供审核）','text',player.real_name || ''),
    {...field('phone','手机号（供审核）','number',player.phone || ''),placeholder:'请输入 11 位手机号'}, tier];
}
function schedule(prefix,label,at) {
  const [day,time] = stamp(at).split(' ');
  return [field(prefix+'Day',label+'日期','date',day),field(prefix+'Time',label+'时间','time',time)];
}
function instant(data,key) {
  const [y,m,d]=data[key+'Day'].split('-').map(Number);
  const [h,min]=data[key+'Time'].split(':').map(Number);
  return new Date(y,m-1,d,h,min).toISOString();
}
Page({
  data:{themeOptions:theme.labels,themeIndex:0,themeMenu:false,themeLabel:theme.labels[0],tabs:['赛事','排名','我的'],tab:'赛事',labels,events:[],matches:[],visible:[],ranks:[],me:null,editor:null,busy:false,loading:true,loaded:false,loadError:'',error:'',expandedEvent:null,showHistory:false,history:[],loadWarning:''},
  onLoad(){
    this.onKeyboardHeight = ({height})=>{
      this.keyboardHeight=height;
      if(!height && this.errorScroll)this.scrollToFormError();
    };
    wx.onKeyboardHeightChange?.(this.onKeyboardHeight);
  },
  onShow(){theme.apply(this);this.refresh();},
  onUnload(){
    wx.offKeyboardHeightChange?.(this.onKeyboardHeight);
  },
  revealFormError(selector){
    if(!this.data.editor)return;
    this.errorScroll=selector;
    if(this.keyboardHeight>0){
      wx.hideKeyboard({fail:()=>this.scrollToFormError()});
    } else {
      this.scrollToFormError();
    }
  },
  scrollToFormError(){
    const selector=this.errorScroll;
    this.errorScroll=null;
    if(!this.data.editor || !selector)return;
    wx.pageScrollTo({selector,offsetTop:-16,duration:200});
  },
  toggleTheme(){this.setData({themeMenu:!this.data.themeMenu});},
  changeTheme(event){
    theme.select(this,event.currentTarget.dataset.index);
    this.setData({themeMenu:false});
  },
  async onPullDownRefresh(){try {await this.refresh();} finally {wx.stopPullDownRefresh();}},
  async refresh(){
    const revision=this.revision=(this.revision || 0)+1;
    const tab=this.data.tab;
    this.setData({loading:true,loadError:'',loadWarning:''});
    try {
      const paths = tab==='赛事' ? ['me','events','matches'] : tab==='排名' ? ['rankings'] : ['me','matches','rankings'];
      const results = Object.fromEntries((await Promise.allSettled(paths.map(path=>api(path))))
        .map((result,i)=>[paths[i],result]));
      if(revision!==this.revision)return;
      const required = tab==='赛事' ? 'events' : tab==='排名' ? 'rankings' : 'me';
      if(results[required].status==='rejected')throw results[required].reason;
      const me = results.me ? results.me.value || null : this.data.me;
      const events = results.events?.value || [];
      const matches = results.matches?.value || [];
      const ranks = results.rankings?.value || [];
      const reviews = me?.admin && tab==='我的'
        ? await api('reviews').catch(()=>null) : [];
      const unavailable = {me:'账号',matches:'对阵',rankings:'排名'};
      const warnings = paths.filter(path=>results[path].status==='rejected').map(path=>unavailable[path]);
      if(reviews===null)warnings.push('注册审核');
      if(revision!==this.revision)return;
      const own=me && ranks.find(p=>p.id===me.id);
      const now = Date.now();
      const decorated = matches.map(m => decorate(m, me));
      const byEvent = new Map();
      for (const match of decorated) {
        if (match.event_id == null) continue;
        const key = String(match.event_id);
        if (!byEvent.has(key)) byEvent.set(key, []);
        byEvent.get(key).push(match);
      }
      const nextMatch = decorated.filter(m => m.mine && m.status === 'scheduled' && Date.parse(m.starts_at) >= now)
        .sort((a,b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))[0] || null;
      const eventCards = events.map(event=>{
        const elapsed=Date.parse(event.starts_at)<now;
        const closed=Date.parse(event.deadline)<=now;
        const full=event.enrolled>=event.capacity;
        const pairings=byEvent.get(String(event.id)) || [];
        const canManage=me?.admin && closed && event.enrolled>=2 && results.matches?.status==='fulfilled';
        const action=closed ? (canManage?'pair':'') : event.joined ? 'leave' :
          full || results.me?.status==='rejected' ? '' :
          me && me.review_status!=='approved' ? 'reviewStatus' : event.eligible===false ? '' : 'join';
        return {...event,when:stamp(event.starts_at),cutoff:stamp(event.deadline),pairings,
          remaining:Math.max(0,event.capacity-event.enrolled),action,elapsed,closed,
          eligibilityNote:!closed && !event.joined && me?.review_status==='approved' && event.eligible===false
            ? '当前 '+me.rating+' 分，不符合本组报名条件。' : '',
          entryStatus:elapsed ? (pairings.some(m=>m.status==='scheduled' || m.status==='reported')?'待录入或确认赛果':'已过开赛时间') :
            closed ? (event.joined?'已报名 · 报名截止':'报名截止') :
            event.joined?'已报名':full?'已满员':'报名中'};
      });
      const upcoming=eventCards.filter(e=>!e.elapsed).sort((a,b)=>Number(a.closed)-Number(b.closed) || Date.parse(a.starts_at)-Date.parse(b.starts_at));
      const history=eventCards.filter(e=>e.elapsed).reverse();
      this.setData({me,own:own||null,reviews,reviewLabel:me ? reviewLabels[me.review_status] : '',
        loaded:true,ranks,nextMatch,matches:decorated,
        loadWarning:warnings.length ? warnings.join('、')+'暂时无法加载。' : '',
        ...(tab==='赛事'?{events:upcoming,history}:{})});
      this.filter();
    } catch(e){if(revision===this.revision)this.setData({loadError:e.message});}
    finally {if(revision===this.revision)this.setData({loading:false});}
  },
  filter(){
    const {tab,matches}=this.data;
    this.setData({visible:matches.filter(m=>tab==='我的'&&m.mine)});
  },
  async switchTab(e){
    const tab=e.currentTarget.dataset.tab;
    if(this.data.busy || tab===this.data.tab || !(await this.canLeaveEditor()))return;
    this.setData({tab,editor:null,error:'',loaded:false});
    this.filter();
    await this.refresh();
  },
  async canLeaveEditor(){
    if(!this.data.editor?.dirty)return true;
    const result=await wx.showModal({title:'放弃已填写的内容？',content:'离开后，本次填写的内容会丢失。',confirmText:'放弃',cancelText:'继续填写'});
    return result.confirm;
  },
  toggleHistory(){this.setData({showHistory:!this.data.showHistory});},
  togglePairings(e){
    const {id}=e.currentTarget.dataset;
    this.setData({expandedEvent:this.data.expandedEvent===id?null:id});
  },
  async cancel(){if(await this.canLeaveEditor())this.setData({editor:null,error:''});},
  change(e){this.setData({['editor.fields['+e.currentTarget.dataset.index+'].value']:e.detail.value,'editor.dirty':true,fieldError:null});},
  pick(e){
    const i=e.currentTarget.dataset.index;
    const p=this.data.editor.fields[i].options[e.detail.value];
    this.setData({['editor.fields['+i+'].value']:p.id,['editor.fields['+i+'].display']:p.nickname,'editor.dirty':true,fieldError:null});
  },
  async act(e){
    if(this.data.busy)return;
    let {action,id}=e.currentTarget.dataset;
    const {me,matches}=this.data;
    const eventIntent = action==='join' || action==='leave' ? id : undefined;
    const intent = eventIntent ?? (['login','register'].includes(action) ? this.data.editor?.intent : undefined);
    if(!me && !['login','register'].includes(action))action='login';
    const event = [...this.data.events,...this.data.history].find(item => String(item.id) === String(intent ?? (action==='pair'?id:null)));
    let fields=[],path=action,summary=[],games=null;
    const match=matches.find(m=>m.id===Number(id));
    this.setData({busy:true,error:''});
    try{
      if(['login','register'].includes(action)){
        fields=[{...field('email','邮箱'),placeholder:'例如 name@example.com'},{...field('password','密码','password'),placeholder:action==='register'?'至少 8 位':''}];
        if(action==='register')fields.push(field('nickname','公开昵称'),...await applicationFields());
      } else if(action==='reviewStatus') {
        this.setData({tab:'我的',loaded:false}); this.filter(); await this.refresh(); return;
      } else if(action==='reapply') {
        fields=await applicationFields(me);
      } else if(action==='approve' || action==='reject') {
        path='reviews/'+id+'/'+action;
        const applicant=this.data.reviews.find(item=>String(item.id)===String(id));
        if(applicant)summary=[applicant.real_name+' · '+applicant.nickname,'初始积分 '+applicant.initial_rating+' 分'];
        if(action==='reject')fields=[field('reason','退回原因')];
      } else if(action==='profile') fields=[field('nickname','公开昵称','text',me.nickname)];
      else if(action==='publish'){
        const groups = (await api('divisions')).map(name => ({id:name, nickname:name}));
        const division = { ...select('division','积分组别',groups), value:'公开组', display:'公开组' };
        const start=Date.now()+86400000;
        path='events';fields=[field('title','赛事名称'),division,field('venue','地点','text','广盛家具城'),...schedule('start','开赛',start),...schedule('end','报名截止',start-3600000),field('capacity','人数上限','number','16')];
      } else if(action==='pair'){
        const people=await api('events/'+id+'/roster');
        if(people.length<2)throw Error('至少需要两位已报名选手');
        path='events/'+id+'/pair';
        fields=[select('a','选手一',people),select('b','选手二',people)];
      } else if(['join','leave'].includes(action))path='events/'+id+'/'+action;
      else if(action!=='logout'){
        path='matches/'+id+'/'+action;
        summary=[match.a_name+' 对 '+match.b_name];
        if(match.score)summary.push((action==='correct'?'原比分 ':'逐局比分 ')+match.score);
        if(action==='report' || action==='correct')games=Array.from({length:3},(_,i)=>({number:i+1,scores:(match.games?.[i] || ['','']).map(String)}));
        if(['dispute','correct'].includes(action))fields.push(field('reason','原因'));
      }
      this.setData({fieldError:null,editor:{title:action==='register'?'提交注册申请':labels[action],path,action,fields,summary,games,matchNames:games?[match.a_name,match.b_name]:null,intent:intent ?? null,event:event || null}});
      wx.pageScrollTo({scrollTop:0,duration:0});
    }catch(err){this.setData({error:err.message});}
    finally{this.setData({busy:false});}
  },
  changeScore(e){
    const {game,side}=e.currentTarget.dataset;
    this.setData({['editor.games['+game+'].scores['+side+']']:e.detail.value,'editor.dirty':true,fieldError:null});
  },
  async submit(){
    if(this.data.busy || !this.data.editor)return;
    this.errorScroll=null;
    const {path,action,fields,intent,games,event:target}=this.data.editor;
    this.setData({busy:true,error:'',fieldError:null});
    try{
      const data={};
      for(const [index,f] of fields.entries()){
        const value=String(f.value).trim();
        let message;
        if(!value)message=f.options?'请选择'+f.label:'请填写'+f.label;
        else if(f.key==='phone' && !/^1[3-9]\d{9}$/.test(value))message='请输入有效的 11 位手机号';
        else if(action==='register' && f.key==='password' && String(f.value).length<8)message='密码至少需要 8 位';
        if(message){
          this.setData({fieldError:{index,message}},()=>{
            this.revealFormError('#field-'+index);
          });
          return;
        }
        data[f.key]=f.kind==='password'?f.value:typeof f.value==='string'?value:f.value;
      }
      if(data.startDay)data.starts_at=instant(data,'start');
      if(data.endDay)data.deadline=instant(data,'end');
      if(games){
        data.games=games.map(game=>game.scores).filter(([a,b],i)=>i<2 || a!=='' || b!=='').map(([a,b],i)=>{
          if(!/^\d+$/.test(a) || !/^\d+$/.test(b))throw Error('请填写第 '+(i+1)+' 局双方的比分');
          return [Number(a),Number(b)];
        });
      }
      if(action==='pair'){
        if(data.a===data.b)throw Error('请选择两位不同的选手');
        data.allow_rematch=false;
        const duplicate=target?.pairings.some(m=>m.status!=='void' &&
          ((m.a===data.a && m.b===data.b) || (m.a===data.b && m.b===data.a)));
        if(duplicate){
          const result=await wx.showModal({title:'这两位选手已有对阵',content:'确定要为他们再安排一场比赛吗？',confirmText:'再安排'});
          if(!result.confirm)return;
          data.allow_rematch=true;
        }
      }
      if(this.keyboardHeight>0)wx.hideKeyboard();
      await api(path,data);
      this.setData({editor:null,tab:action==='register' || action==='reapply'?'我的':this.data.tab});
      await this.refresh();
      if(action==='login' && intent!=null && !this.data.loadError){
        const event=this.data.events.find(item=>String(item.id)===String(intent));
        if(event?.action==='join' && this.data.me){
          this.setData({editor:{title:labels.join,path:'events/'+event.id+'/join',action:'join',fields:[],intent,event}});
          return;
        }
        if(event?.action==='reviewStatus'){
          this.setData({tab:'我的',loaded:false});
          await this.refresh();
        } else {
          wx.showToast({title:event?.joined?'你已报名':'当前赛事暂无法报名',icon:'none'});
          return;
        }
      }
      const messages={login:'已登录',register:'已提交，等待审核',reapply:'已提交，等待审核',join:'报名成功',leave:'已退赛',logout:'已退出'};
      wx.showToast({title:messages[action] || '操作成功',icon:'none'});
    }catch(e){this.setData({error:e.message},()=>this.revealFormError('#editor-error'));}
    finally{this.setData({busy:false});}
  }
});
