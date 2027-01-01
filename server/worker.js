// Online games: one Durable Object per game, which both players are connected to. Everything else is a static file.
import { DurableObject } from "cloudflare:workers";
import { act, checkTime, clockOf, isRunning, newRoom, openSeat, readOptions, seatOf, stateFor } from "./rules.js";

const KEEP = 7 * 24 * 60 * 60 * 1000; // an untouched game is deleted after a week
const isToken = token => typeof token === "string" && /^[0-9a-f]{32}$/.test(token);

export default {
    async fetch(request, env){
        const { pathname } = new URL(request.url);
        if(pathname === "/api/games" && request.method === "POST") return create(request, env);
        const id = /^\/api\/games\/([a-z0-9]{10})$/.exec(pathname)?.[1];
        if(!id) return new Response("Not found", { status: 404 });
        if(request.headers.get("Upgrade") !== "websocket") return new Response("Expected a websocket", { status: 426 });
        const { success } = await env.LIMIT_JOIN.limit({ key: addressOf(request) });
        if(!success) return new Response("Too many connections", { status: 429 });
        return env.ROOMS.getByName(id).fetch(request);
    },
};

const addressOf = request => request.headers.get("CF-Connecting-IP") ?? "local";

async function create(request, env){
    const { success } = await env.LIMIT.limit({ key: addressOf(request) });
    if(!success) return new Response("Too many games", { status: 429 });
    let body = null;
    const length = request.headers.get("Content-Length"); // missing when a body of any size is streamed
    if(length && Number(length) <= 300) body = await request.json().catch(() => null);
    const options = readOptions(body ?? undefined);
    if(!options || !isToken(body.token)) return new Response("Bad request", { status: 400 });
    // 10 characters out of 32 can't be guessed.
    const id = [...crypto.getRandomValues(new Uint8Array(10))].map(byte => "abcdefghjkmnpqrstuvwxyz023456789"[byte % 32]).join("");
    await env.ROOMS.getByName(id).create(options, body.token);
    return Response.json({ id });
}

export class Room extends DurableObject{
    constructor(ctx, env){
        super(ctx, env);
        ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
        ctx.blockConcurrencyWhile(async () => {
            this.room = await ctx.storage.get("room");
        });
    }

    async create(options, token){
        this.room = newRoom(options, token);
        await this.save();
    }

    fetch(){
        // Connections that didn't join must never keep a player out.
        const strangers = this.ctx.getWebSockets().filter(socket => !socket.deserializeAttachment()?.secret);
        for(const socket of strangers.slice(9)) socket.close(1013, "Too many connections");
        const [client, server] = Object.values(new WebSocketPair());
        this.ctx.acceptWebSocket(server);
        return new Response(null, { status: 101, webSocket: client });
    }

    // Sockets outlive this object's memory, so who they belong to is attached to them: { color } or, before joining, { token }.
    async webSocketMessage(socket, text){
        if(this.isFlood(socket)) return socket.close(1008, "Too many messages");
        let message;
        try{
            message = JSON.parse(text.length < 300 ? text : "");
        }catch{
            return socket.close(1008, "Bad message");
        }
        if(!this.room) return this.send(socket, { type: "missing" });
        const attached = socket.deserializeAttachment();
        if(message?.type === "join" && isToken(message.token)) return this.join(socket, message.token);
        if(message?.type === "accept" && attached?.token) return this.accept(socket, attached.token);
        if(!attached?.color || !message) return;
        if(message.type === "cancel" && openSeat(this.room)) return this.remove();
        // Colors swap in a rematch, so the seat is looked up by the secret.
        if(act(this.room, seatOf(this.room, attached.secret), message, Date.now())){
            await this.save();
            this.broadcast();
        }else this.broadcast(socket, { refused: true }); // the browser may be showing a move that didn't happen
    }

    // More than 60 messages in 10 seconds. Only in memory: after a sleep there was no flood.
    isFlood(socket){
        const now = Date.now();
        this.counts ??= new WeakMap();
        let count = this.counts.get(socket);
        if(!count || now - count.since > 10000) this.counts.set(socket, count = { since: now, messages: 0 });
        return ++count.messages > 60;
    }

    socketsOf(token){
        return this.ctx.getWebSockets().filter(socket => socket.readyState === WebSocket.OPEN && socket.deserializeAttachment()?.secret === token);
    }

    async join(socket, token){
        const color = seatOf(this.room, token);
        if(color){
            for(const old of this.socketsOf(token).filter(other => other !== socket).slice(4)) old.close(1013, "Too many tabs");
            socket.serializeAttachment({ color, secret: token });
            if(this.room.away[color]){
                this.room.away[color] = 0;
                await this.ctx.storage.put("room", this.room);
            }
            return this.broadcast(socket, { joined: true }); // so it knows that a move it hasn't seen confirmed was lost
        }
        const open = openSeat(this.room);
        if(!open) return this.send(socket, { type: "full" });
        socket.serializeAttachment({ token });
        const { minutes, increment } = this.room;
        this.send(socket, { type: "invite", color: open, minutes, increment });
    }

    async accept(socket, token){
        const open = openSeat(this.room);
        if(open && !seatOf(this.room, token)){
            this.room.seats[open] = token;
            await this.save();
        }
        return this.join(socket, token);
    }

    async webSocketClose(socket){
        const secret = socket.deserializeAttachment()?.secret;
        const color = this.room && secret && seatOf(this.room, secret);
        if(!color || this.socketsOf(secret).some(other => other !== socket)) return; // a stranger, or another tab is still open
        this.room.away[color] = Date.now();
        await this.ctx.storage.put("room", this.room);
        this.broadcast(null, {}, socket);
    }

    webSocketError(socket){
        return this.webSocketClose(socket);
    }

    async alarm(){
        if(!this.room) return;
        if(checkTime(this.room, Date.now())){
            await this.save();
            return this.broadcast();
        }
        if(Date.now() - this.room.savedAt < KEEP) return this.schedule();
        await this.remove();
    }

    async remove(){
        this.room = undefined;
        for(const socket of this.ctx.getWebSockets()) this.send(socket, { type: "missing" });
        await this.ctx.storage.deleteAlarm();
        await this.ctx.storage.deleteAll();
    }

    async save(){
        this.room.savedAt = Date.now();
        await this.ctx.storage.put("room", this.room);
        await this.schedule();
    }

    // One alarm for both: the flag falling, and the clean-up.
    schedule(){
        const now = Date.now();
        const turn = this.room.moves.length % 2 ? "b" : "w";
        return this.ctx.storage.setAlarm(isRunning(this.room) ? now + clockOf(this.room, turn, now) + 1 : this.room.savedAt + KEEP);
    }

    send(socket, message){
        try{
            socket.send(JSON.stringify(message));
        }catch{
            // Already gone; it gets everything again when it reconnects.
        }
    }

    // Sends everyone the whole state. extra is only for one socket; gone is one that is closing.
    broadcast(one = null, extra = {}, gone = null){
        if(!this.room) return;
        const players = this.ctx.getWebSockets().filter(socket => socket !== gone && socket.readyState === WebSocket.OPEN)
            .map(socket => [socket, seatOf(this.room, socket.deserializeAttachment()?.secret ?? "")]).filter(([, color]) => color);
        const present = { w: false, b: false };
        for(const [, color] of players) present[color] = true;
        const now = Date.now();
        for(const [socket, color] of players) this.send(socket, { ...stateFor(this.room, color, now), present, ...(socket === one ? extra : {}) });
    }
}
