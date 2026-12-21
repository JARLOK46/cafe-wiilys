import assert from "node:assert/strict";
import test from "node:test";
import https from "node:https";
import {EventEmitter} from "node:events";
import {generateVAPIDKeys} from "web-push";
import {randomUUID,randomBytes} from "node:crypto";
import {POST} from "../app/api/push/dispatch/route.ts";

test("dispatch: un lote autorizado, webpush cifrado, bloqueo de destinos y respuestas",async t=>{
  const keys=generateVAPIDKeys();
  Object.assign(process.env,{SUPABASE_URL:"https://example.invalid",SUPABASE_PUBLISHABLE_KEY:"sb_publishable_test",
    NEXT_PUBLIC_VAPID_PUBLIC_KEY:keys.publicKey,VAPID_PRIVATE_KEY:keys.privateKey,PUSH_DISPATCH_SECRET:randomUUID()});
  const token=randomUUID();
  const jobs=["https://web.push.apple.com/201","https://fcm.googleapis.com/410","https://updates.push.services.mozilla.com/429",
    "https://fcm.googleapis.com.evil.invalid/","https://fcm.googleapis.com@127.0.0.1/test","http://fcm.googleapis.com/","https://fcm.googleapis.com:8888/"].map(endpoint=>({
    endpoint,id:randomUUID(),alert_id:randomUUID(),kind:"idle",auth:randomBytes(16).toString("base64url"),p256dh:generateVAPIDKeys().publicKey
  }));
  let results;
  const calls=t.mock.method(https,"request",(options,callback)=>{
    assert.match(options.headers.Authorization,/^vapid /);
    const req=new EventEmitter();
    req.write=bytes=>assert.ok(Buffer.isBuffer(bytes)&&!bytes.includes("turno"));
    req.end=()=>{
      const response=new EventEmitter();
      response.statusCode=Number(options.path.slice(1));
      callback(response);
      response.emit("end");
    };
    return req;
  });
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    const args=JSON.parse(options.body);
    assert.equal(args.p_secret,process.env.PUSH_DISPATCH_SECRET);
    if(args.p_token!==token)return new Response(null,{status:403});
    if(url.pathname.endsWith("/claim_push"))return Response.json(jobs);
    assert.equal(url.pathname,"/rest/v1/rpc/finish_push");
    results=args.p_results;
    return new Response(null,{status:204});
  });
  const post=token=>POST(new Request("https://example.invalid",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token})}));
  assert.equal((await post("wrong")).status,400);
  assert.equal((await post(randomUUID())).status,403);
  assert.equal((await post(token)).status,204);
  assert.equal(calls.mock.callCount(),3);
  assert.deepEqual(results.map(r=>r.status),["sent","expired","retry","expired","expired","expired","expired"]);
});
