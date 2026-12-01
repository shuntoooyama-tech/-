"use strict";
const http = require("node:http");
const { randomUUID } = require("node:crypto");
const { WebSocket, WebSocketServer } = require("ws");
const PORT = Number(process.env.PORT || 10000);
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
const validUnits = new Set(["sprout","guard","archer","healer","runner","mushroom","crab","owl","dragon","sea_turtle","dolphin","octopus","angler","seahorse","shark","seal","whale","jelly","fire_fox","lava_boar","ash_eagle","cinder_wolf","rock_lizard","magma_salamander","ember_bat","flame_dragon","volcanic_crab","ikenichicken","sniper_panda","snake_queen"]);
const MAX_MESSAGES_PER_10_SECONDS = 120;
const RECONNECT_GRACE_MS = 25000;
const MAX_SUMMONS_PER_PLAYER = 120;
function cleanProfile(profile={}) {
  const level=value=>Math.max(1,Math.min(10,Math.floor(Number(value)||1)));
  return {castleLevel:level(profile.castleLevel),capacityLevel:level(profile.capacityLevel),efficiencyLevel:level(profile.efficiencyLevel)};
}
const server = http.createServer((req,res) => {
  if (req.url === "/" || req.url === "/healthz") {
    res.writeHead(200,{"content-type":"application/json; charset=utf-8"});
    res.end(JSON.stringify({ok:true,service:"shizen-charity-matchmaker"}));
  } else { res.writeHead(404); res.end("Not found"); }
});
const wss = new WebSocketServer({noServer:true,maxPayload:4096});
const matches = new Map();
let waiting = [];
function send(client,data) { if (client && client.ws.readyState===WebSocket.OPEN) client.ws.send(JSON.stringify(data)); }
function sendMatch(match,data) { match.players.forEach(client=>send(client,data)); }
function removeFromQueue(client) { waiting=waiting.filter(item=>item!==client); }
function finishMatch(match,message) {
  if (!match || !matches.has(match.id)) return;
  sendMatch(match,message);
  match.players.forEach(client=>{if(client.reconnectTimer)clearTimeout(client.reconnectTimer);client.matchId=null;client.disconnected=false;});
  matches.delete(match.id);
}
function resumeMatch(client,sessionId) {
  if(typeof sessionId!=="string" || sessionId.length<16 || sessionId.length>128)return false;
  for(const match of matches.values()) {
    const playerIndex=match.players.findIndex(player=>player.disconnected && player.sessionId===sessionId);
    if(playerIndex<0)continue;
    const previous=match.players[playerIndex],opponent=match.players[1-playerIndex];
    if(previous.reconnectTimer)clearTimeout(previous.reconnectTimer);
    match.players[playerIndex]=client;client.matchId=match.id;client.sessionId=sessionId;
    match.summonCounts.set(client.id,match.summonCounts.get(previous.id)||0);
    send(client,{type:"resumed",matchId:match.id,playerIndex});
    send(opponent,{type:"opponent_reconnected"});
    return true;
  }
  return false;
}
function tryPair() {
  waiting=waiting.filter(client=>client.ws.readyState===WebSocket.OPEN && !client.matchId);
  while(waiting.length>=2) {
    const players=[waiting.shift(),waiting.shift()];
    const match={id:randomUUID(),players,ready:new Set(),profiles:[null,null],summonCounts:new Map(players.map(p=>[p.id,0]))};
    players.forEach(p=>{p.matchId=match.id;});
    matches.set(match.id,match);
    players.forEach((p,playerIndex)=>send(p,{type:"match_found",matchId:match.id,playerIndex}));
  }
}
function queue(client) {
  if(client.matchId){send(client,{type:"error",code:"already_in_match",message:"対戦中です。"});return;}
  if(waiting.includes(client)){send(client,{type:"queued",position:1});return;}
  waiting.push(client);send(client,{type:"queued",position:1});tryPair();
}
function onMessage(client,raw) {
  const now=Date.now();
  if(now-client.windowStarted>=10000){client.windowStarted=now;client.messageCount=0;}
  if(++client.messageCount>MAX_MESSAGES_PER_10_SECONDS){send(client,{type:"error",code:"rate_limited",message:"操作が多すぎます。"});client.ws.close(1008,"Rate limited");return;}
  let message;try{message=JSON.parse(raw.toString());}catch{send(client,{type:"error",code:"invalid_json",message:"メッセージを読み取れません。"});return;}
  if(!message || typeof message.type!=="string"){send(client,{type:"error",code:"invalid_message",message:"メッセージ形式が違います。"});return;}
  switch(message.type){
    case "ping": send(client,{type:"pong"});break;
    case "join_queue": {if(typeof message.sessionId==="string")client.sessionId=message.sessionId;queue(client);break;}
    case "resume": {if(!resumeMatch(client,message.sessionId))send(client,{type:"error",code:"resume_failed",message:"Match could not be resumed"});break;}
    case "cancel_queue": removeFromQueue(client);send(client,{type:"queue_cancelled"});break;
    case "ready":{
      const match=matches.get(client.matchId);
      if(!match){send(client,{type:"error",code:"not_in_match",message:"対戦相手が見つかっていません。"});break;}
      const playerIndex=match.players.indexOf(client);match.profiles[playerIndex]=cleanProfile(message.profile||{});
      match.ready.add(client.id);sendMatch(match,{type:"ready_update",readyCount:match.ready.size,playerCount:match.players.length});
      if(match.ready.size===match.players.length)sendMatch(match,{type:"start",matchId:match.id,profiles:match.profiles});
      break;
    }
    case "battle_upgrade":{
      const match=matches.get(client.matchId);if(!match||!(message.upgrade==="capacity"||message.upgrade==="efficiency")){send(client,{type:"error",code:"invalid_upgrade",message:"強化操作が無効です。"});break;}
      sendMatch(match,{type:"battle_upgrade",playerIndex:match.players.indexOf(client),upgrade:message.upgrade});break;
    }
    case "summon":{
      const match=matches.get(client.matchId);
      if(!match || !validUnits.has(message.unitId)){send(client,{type:"error",code:"invalid_summon",message:"このキャラクターは使えません。"});break;}
      const count=match.summonCounts.get(client.id)||0;
      if(count>=MAX_SUMMONS_PER_PLAYER){send(client,{type:"error",code:"summon_limit",message:"この対戦での召喚上限です。"});break;}
      match.summonCounts.set(client.id,count+1);
      const level=Math.max(1,Math.min(999,Math.floor(Number(message.level)||1)));
      sendMatch(match,{type:"summon",playerIndex:match.players.indexOf(client),unitId:message.unitId,level});break;
    }
    case "concede":{
      const match=matches.get(client.matchId);if(!match)break;
      finishMatch(match,{type:"game_over",reason:"concede",winnerIndex:1-match.players.indexOf(client)});break;
    }
    default: send(client,{type:"error",code:"unknown_type",message:"未対応の操作です。"});
  }
}
server.on("upgrade",(req,socket,head)=>{
  const origin=req.headers.origin;
  if(allowedOrigins.length && (!origin || !allowedOrigins.includes(origin))){socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");socket.destroy();return;}
  if(req.url!=="/ws"){socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");socket.destroy();return;}
  wss.handleUpgrade(req,socket,head,ws=>wss.emit("connection",ws,req));
});
wss.on("connection",ws=>{
  const client={id:randomUUID(),ws,matchId:null,sessionId:null,disconnected:false,reconnectTimer:null,windowStarted:Date.now(),messageCount:0,isAlive:true};
  ws.on("pong",()=>{client.isAlive=true;});
  ws.on("message",raw=>onMessage(client,raw));
  ws.on("close",()=>{
    removeFromQueue(client);
    const match=matches.get(client.matchId);
    if(match){const playerIndex=match.players.indexOf(client),opponent=match.players.find(p=>p!==client);if(playerIndex<0)return;client.disconnected=true;send(opponent,{type:"opponent_reconnecting"});client.reconnectTimer=setTimeout(()=>{if(matches.get(match.id)===match&&match.players[playerIndex]===client)finishMatch(match,{type:"opponent_disconnected",winnerIndex:1-playerIndex});},RECONNECT_GRACE_MS);}
  });
  ws.on("error",()=>{});
  send(client,{type:"connected"});
});
const heartbeat=setInterval(()=>wss.clients.forEach(ws=>{if(ws.isAlive===false)return ws.terminate();ws.isAlive=false;ws.ping();}),30000);
server.listen(PORT,"0.0.0.0",()=>console.log("Matchmaking server listening on port "+PORT));
server.on("close",()=>clearInterval(heartbeat));
process.on("SIGTERM",()=>{
  waiting=[];
  matches.forEach(match=>finishMatch(match,{type:"server_restart"}));
  wss.clients.forEach(ws=>ws.close(1001,"Server restarting"));
  server.close(()=>process.exit(0));
});