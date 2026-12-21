/* Sent PJHAs kept on this phone (IndexedDB), so crews can check a form went out and get its PDF again.
   Used by index.html (saves one after each successful Submit) and sent.html (lists them).
   Nothing here leaves the phone. Keeps the newest KEEP forms, and none older than DAYS. */
(function(){
  'use strict';
  var DB='pjha-sent',STORE='sent',KEEP=100,DAYS=120;
  function open(){return new Promise(function(ok,no){
    if(!window.indexedDB)return no(new Error('This browser can’t keep forms'));
    var r=indexedDB.open(DB,1);
    r.onupgradeneeded=function(){var s=r.result.createObjectStore(STORE,{keyPath:'id'});s.createIndex('sentAt','sentAt')};
    r.onsuccess=function(){ok(r.result)};r.onerror=function(){no(r.error)};
  })}
  function tx(mode,fn){return open().then(function(db){return new Promise(function(ok,no){
    var t=db.transaction(STORE,mode),s=t.objectStore(STORE),out=fn(s);
    t.oncomplete=function(){db.close();ok(out&&'result' in out?out.result:out)};
    t.onerror=t.onabort=function(){db.close();no(t.error)};
  })})}
  function all(){return tx('readonly',function(s){return s.getAll()}).then(function(a){return(a||[]).sort(function(x,y){return y.sentAt-x.sentAt})})}
  function trim(){return all().then(function(a){var cut=Date.now()-DAYS*864e5,old=a.filter(function(e,i){return i>=KEEP||e.sentAt<cut});
    if(old.length)return tx('readwrite',function(s){old.forEach(function(e){s.delete(e.id)})})})}
  var Sent=window.PjhaSent={
    /* entry: {filename, client, pad, date, units, jobDesc, sentTo:[], test, pages, pdf:Blob} */
    add:function(entry){
      entry.id=entry.id||(Date.now().toString(36)+Math.random().toString(36).slice(2,7));
      entry.sentAt=entry.sentAt||Date.now();
      if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(function(){});
      return tx('readwrite',function(s){s.put(entry)}).then(trim).then(function(){return entry});
    },
    list:all,
    get:function(id){return tx('readonly',function(s){return s.get(id)})},
    remove:function(id){return tx('readwrite',function(s){s.delete(id)})},
    count:function(){return tx('readonly',function(s){return s.count()})},
    KEEP:KEEP,DAYS:DAYS
  };
})();
