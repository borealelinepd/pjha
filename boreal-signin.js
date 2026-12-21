/* Boreal sign-in: one sign-in for every borealpd.com app. The same file goes in every app.
   Version 1.1 (1.1 adds optional mode, BorealSignin.signIn() and the borealsignin event)

   Put this near the end of an app's page, before its other scripts:
     <script>window.BOREAL_SIGNIN={signinPage:'https://borealpd.com/signin/'}</script>
     <script src="boreal-signin.js"></script>
   and add boreal-signin.js to the app's service worker list so it works with no signal.

   What it does:
   - With signal: asks api.borealpd.com who is signed in. Not signed in (or App access unticked in the
     Employees table): goes to the sign-in page, which comes back here afterwards.
   - With no signal: lets the app open if it was signed in on this phone within the last 7 days
     (the Worker's OFFLINE_DAYS), so crews on a lease keep working.
   - Shows a slim bar at the bottom: who is signed in, and Sign out.

   Settings (window.BOREAL_SIGNIN):
     signinPage  the hub's sign-in page (test copy: https://test.borealpd.com/signin/)
     api         https://api.borealpd.com
     bar         false = no bottom bar (the app shows BorealSignin.user itself)
     test        true = the bar also says TEST COPY
     optional    true = the app also works signed out (certs): no cover and no automatic trip to the
                 sign-in page; the app shows its own Sign in button and calls BorealSignin.signIn()
   Other scripts can read window.BorealSignin.user ({email,name}) and call BorealSignin.signOut().
   A "borealsignin" event fires on window whenever the sign-in is checked (event.detail = the user or null).
*/
(function(){
  'use strict';
  var cfg=Object.assign({signinPage:'https://borealpd.com/signin/',api:'https://api.borealpd.com',bar:true,test:false,optional:false},window.BOREAL_SIGNIN||{});
  var KEY='boreal-signin',HOUR=36e5,lastCheck=0,cover=null,bar=null;
  var S=window.BorealSignin={user:null,signOut:signOut,check:check,signIn:signIn};

  function readLocal(){
    try{var j=JSON.parse(localStorage.getItem(KEY)||'null');if(j&&j.user&&j.offlineUntil>Date.now())return j}catch(e){}
    // Signed in from another borealpd.com app on this phone: the shared bp_user cookie says who.
    var m=/(?:^|;\s*)bp_user=([\w-]+)/.exec(document.cookie);
    if(m){try{var c=JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g,'+').replace(/_/g,'/')))));
      if(c&&c.e&&c.u>Date.now())return{user:{email:c.e,name:c.n||''},offlineUntil:c.u}}catch(e){}}
    return null;
  }
  function save(j){try{localStorage.setItem(KEY,JSON.stringify({user:j.user,offlineUntil:j.offlineUntil}))}catch(e){}}
  function forget(){try{localStorage.removeItem(KEY)}catch(e){}}
  function goSignin(){location.replace(cfg.signinPage+'?back='+encodeURIComponent(location.href))}
  function signIn(){location.href=cfg.signinPage+'?back='+encodeURIComponent(location.href)}
  function emit(){try{window.dispatchEvent(new CustomEvent('borealsignin',{detail:S.user}))}catch(e){}}

  function el(tag,css,html){var d=document.createElement(tag);d.style.cssText=css;if(html!=null)d.innerHTML=html;return d}
  function esc(t){return String(t==null?'':t).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}

  function showCover(msg,retry){
    if(!cover){cover=el('div','position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;padding:24px;'
      +'background:#0f1b3d;color:#fff;font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-align:center');
      (document.body||document.documentElement).appendChild(cover)}
    cover.innerHTML='<div style="max-width:340px"><div style="font-size:20px;font-weight:600;margin-bottom:8px">Boreal Field Apps</div><div>'+msg+'</div>'
      +(retry?'<button type="button" style="margin-top:16px;font:600 16px system-ui,sans-serif;min-height:46px;padding:0 22px;border-radius:10px;border:0;background:#e2a21a;color:#13171c">Try again</button>':'')+'</div>';
    if(retry)cover.querySelector('button').onclick=function(){check(true)};
  }
  function hideCover(){if(cover){cover.remove();cover=null}}
  function hideBar(){if(bar){bar.remove();bar=null;document.body.style.paddingBottom=''}}

  function showBar(){
    if(!cfg.bar||!S.user)return;
    if(!bar){bar=el('div','position:fixed;left:0;right:0;bottom:0;z-index:2147483645;display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap;'
      +'padding:4px 10px calc(4px + env(safe-area-inset-bottom));background:'+(cfg.test?'#ffd84d':'#0f1b3d')+';color:'+(cfg.test?'#13171c':'#dfe5f3')
      +';font:13px/1.3 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif');
      document.body.appendChild(bar);document.body.style.paddingBottom='34px'}
    bar.innerHTML=(cfg.test?'<b>TEST COPY</b> · ':'')+'Signed in as <b>'+esc(S.user.name||S.user.email)+'</b>'
      +' <button type="button" style="font:600 13px system-ui,sans-serif;background:none;border:1px solid currentColor;color:inherit;border-radius:14px;padding:2px 10px;min-height:28px">Sign out</button>';
    bar.querySelector('button').onclick=function(){if(confirm('Sign out of the Boreal apps on this phone?'))signOut()};
  }

  function check(force){
    if(!force&&Date.now()-lastCheck<HOUR)return;
    lastCheck=Date.now();
    var had=readLocal();
    if(navigator.onLine===false){if(had||cfg.optional)return;showCover('You need signal once to sign in. Open this app again when you have signal.',true);return}
    var ctl=window.AbortController?new AbortController():null,t=setTimeout(function(){if(ctl)ctl.abort()},10000);
    fetch(cfg.api+'/auth/me',{credentials:'include',cache:'no-store',signal:ctl?ctl.signal:undefined})
      .then(function(r){return r.json().catch(function(){return{}}).then(function(j){return{status:r.status,j:j}})})
      .then(function(x){
        clearTimeout(t);
        if(x.status===200&&x.j.ok){S.user=x.j.user;save(x.j);hideCover();showBar();emit();return}
        if(x.status===401){forget();if(cfg.optional){S.user=null;hideBar();emit();return}goSignin();return}
        throw new Error('server '+x.status);
      })
      .catch(function(){ // no answer: weak signal, or the server is down
        clearTimeout(t);
        if(had||cfg.optional)return;
        showCover('Couldn\u2019t check your sign-in. You need signal once to sign in.',true);
      });
  }

  function signOut(){
    forget();S.user=null;
    var go=cfg.optional?function(){hideBar();emit()}:function(){location.href=cfg.signinPage+'?back='+encodeURIComponent(location.href)};
    fetch(cfg.api+'/auth/signout',{method:'POST',credentials:'include'}).then(go,go);
  }

  function start(){
    var had=readLocal();
    if(had){S.user=had.user;showBar()}else if(!cfg.optional)showCover('Checking your sign-in\u2026',false);
    check(true);
    document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible')check(false)});
    addEventListener('online',function(){if(!S.user)check(true)});
  }
  if(document.body)start();else document.addEventListener('DOMContentLoaded',start);
})();
