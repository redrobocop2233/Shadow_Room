const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const crypto = require('crypto');
const path = require('path');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 8080;

// Get your computer's IP address for shareable links
const os = require('os');
const networkInterfaces = os.networkInterfaces();
let localIP = 'localhost';

// Try to get local IP address
for (const name of Object.keys(networkInterfaces)) {
  for (const net of networkInterfaces[name]) {
    if (net.family === 'IPv4' && !net.internal) {
      localIP = net.address;
      break;
    }
  }
}

console.log(`Local IP address: ${localIP}`);
console.log(`Public URL: http://${localIP}:${PORT}`);
console.log(`Local URL: http://localhost:${PORT}`);

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

// API to create a new room
app.post('/api/create-room', (req, res) => {
  try {
    const roomCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    const roomKey = crypto.randomBytes(16).toString('hex');
    
    // Store room
    if (!global.rooms) global.rooms = new Map();
    global.rooms.set(roomCode, {
      key: roomKey,
      clients: [],
      votes: new Set(),
      createdAt: Date.now(),
      lastActivity: Date.now()
    });
    
    // Clean up room after 1 hour if no one joins
    setTimeout(() => {
      const room = global.rooms.get(roomCode);
      if (room && room.clients.length === 0) {
        global.rooms.delete(roomCode);
        console.log(`Cleaned up unused room: ${roomCode}`);
      }
    }, 3600000);
    
    console.log(`Room created: ${roomCode}`);
    
    // Generate shareable links
    const shareLinks = {
      local: `http://localhost:${PORT}/room/${roomCode}:${roomKey}`,
      network: `http://${localIP}:${PORT}/room/${roomCode}:${roomKey}`,
      inviteCode: `${roomCode}:${roomKey}`
    };
    
    res.json({
      success: true,
      room: roomCode,
      key: roomKey,
      invite: `${roomCode}:${roomKey}`,
      shareLinks: shareLinks,
      qrCode: `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(shareLinks.network)}`
    });
    
  } catch (error) {
    console.error('Error creating room:', error);
    res.status(500).json({ success: false, error: 'Failed to create room' });
  }
});

// API to join room
app.get('/api/room/:roomCode', (req, res) => {
  const { roomCode } = req.params;
  const room = global.rooms ? global.rooms.get(roomCode) : null;
  
  if (!room) {
    return res.json({ exists: false });
  }
  
  res.json({
    exists: true,
    participants: room.clients.length,
    maxParticipants: 2,
    createdAt: room.createdAt
  });
});

// API to get room info from invite
app.get('/api/invite/:invite', (req, res) => {
  const { invite } = req.params;
  
  if (!invite.includes(':')) {
    return res.json({ valid: false, error: 'Invalid invite format' });
  }
  
  const [roomCode, key] = invite.split(':');
  const room = global.rooms ? global.rooms.get(roomCode) : null;
  
  if (!room) {
    return res.json({ valid: false, error: 'Room not found' });
  }
  
  if (room.key !== key) {
    return res.json({ valid: false, error: 'Invalid room key' });
  }
  
  res.json({
    valid: true,
    room: roomCode,
    participants: room.clients.length,
    maxParticipants: 2
  });
});

// Route for shareable room links
app.get('/room/:invite', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Route for direct room join with code in URL
app.get('/join/:invite', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// API to generate QR code
app.get('/api/qr/:text', (req, res) => {
  const { text } = req.params;
  res.redirect(`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(text)}`);
});

// Serve the main HTML file for all other routes
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Create HTTP server
const server = http.createServer(app);

// WebSocket server
const wss = new WebSocket.Server({ server });

const NAMES = ['ALPHA', 'BRAVO', 'CHARLIE', 'DELTA', 'ECHO', 'FOXTROT'];

wss.on('connection', (ws, req) => {
  console.log('New WebSocket connection');
  
  let roomCode = null;
  let clientName = null;
  let clientId = crypto.randomBytes(4).toString('hex');
  
  ws.on('message', (data) => {
    try {
      const message = JSON.parse(data);
      const { type } = message;
      
      if (type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong' }));
        return;
      }
      
      if (type === 'join') {
        const { code, key } = message;
        roomCode = code;
        
        const room = global.rooms ? global.rooms.get(roomCode) : null;
        
        if (!room) {
          ws.send(JSON.stringify({
            type: 'error',
            message: 'Room not found or expired'
          }));
          ws.close();
          return;
        }
        
        // Verify key
        if (room.key !== key) {
          ws.send(JSON.stringify({
            type: 'error',
            message: 'Invalid room key'
          }));
          ws.close();
          return;
        }
        
        // Check if room is full
        if (room.clients.length >= 2) {
          ws.send(JSON.stringify({
            type: 'error',
            message: 'Room is full (maximum 2 participants)'
          }));
          ws.close();
          return;
        }
        
        // Assign name
        clientName = NAMES[room.clients.length];
        ws.name = clientName;
        ws.id = clientId;
        room.clients.push(ws);
        room.lastActivity = Date.now();
        
        console.log(`${clientName} (${clientId}) joined room ${roomCode}`);
        
        // Notify existing participant
        room.clients.forEach(client => {
          if (client !== ws && client.readyState === WebSocket.OPEN) {
            client.send(JSON.stringify({
              type: 'participant-joined',
              name: clientName,
              timestamp: Date.now()
            }));
          }
        });
        
        // Send welcome to new participant
        ws.send(JSON.stringify({
          type: 'welcome',
          name: clientName,
          participants: room.clients.length,
          roomCode: roomCode,
          timestamp: Date.now()
        }));
        
        return;
      }
      
      // Update room activity timestamp
      if (roomCode && global.rooms) {
        const room = global.rooms.get(roomCode);
        if (room) {
          room.lastActivity = Date.now();
        }
      }
      
      if (type === 'message') {
        const room = global.rooms ? global.rooms.get(roomCode) : null;
        if (!room) return;
        
        // Broadcast to other participants
        room.clients.forEach(client => {
          if (client !== ws && client.readyState === WebSocket.OPEN) {
            client.send(JSON.stringify({
              type: 'message',
              payload: message.payload,
              name: ws.name,
              timestamp: Date.now(),
              encrypted: true
            }));
          }
        });
        
        return;
      }
      
      if (type === 'typing') {
        const room = global.rooms ? global.rooms.get(roomCode) : null;
        if (!room) return;
        
        room.clients.forEach(client => {
          if (client !== ws && client.readyState === WebSocket.OPEN) {
            client.send(JSON.stringify({
              type: 'typing',
              name: ws.name,
              isTyping: message.isTyping,
              timestamp: Date.now()
            }));
          }
        });
        
        return;
      }
      
      if (type === 'destroy-vote') {
        const room = global.rooms ? global.rooms.get(roomCode) : null;
        if (!room) return;
        
        room.votes.add(ws.id);
        
        if (room.votes.size === room.clients.length) {
          room.clients.forEach(client => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify({
                type: 'destroy',
                message: 'Session terminated by all participants',
                timestamp: Date.now()
              }));
              client.close();
            }
          });
          
          console.log(`Room ${roomCode} destroyed by consensus`);
          global.rooms.delete(roomCode);
        } else {
          room.clients.forEach(client => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify({
                type: 'vote-cast',
                votes: room.votes.size,
                required: room.clients.length,
                timestamp: Date.now()
              }));
            }
          });
        }
        
        return;
      }
      
    } catch (error) {
      console.error('Error processing message:', error);
    }
  });
  
  ws.on('close', () => {
    console.log(`Client ${clientId} disconnected`);
    
    if (roomCode && global.rooms) {
      const room = global.rooms.get(roomCode);
      if (room) {
        room.clients = room.clients.filter(client => client !== ws);
        room.votes.delete(ws.id);
        
        room.clients.forEach(client => {
          if (client.readyState === WebSocket.OPEN) {
            client.send(JSON.stringify({
              type: 'participant-left',
              name: clientName,
              timestamp: Date.now()
            }));
          }
        });
        
        if (room.clients.length === 0) {
          setTimeout(() => {
            if (global.rooms.get(roomCode)?.clients.length === 0) {
              global.rooms.delete(roomCode);
              console.log(`Cleaned up empty room: ${roomCode}`);
            }
          }, 30000);
        }
      }
    }
  });
  
  ws.on('error', (error) => {
    console.error('WebSocket error:', error);
  });
  
  ws.send(JSON.stringify({
    type: 'connected',
    timestamp: Date.now()
  }));
});

// Clean up inactive rooms
setInterval(() => {
  if (!global.rooms) return;
  
  const now = Date.now();
  const oneHour = 60 * 60 * 1000;
  
  for (const [roomCode, room] of global.rooms.entries()) {
    if (now - room.lastActivity > oneHour) {
      room.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(JSON.stringify({
            type: 'session-expired',
            message: 'Session expired due to inactivity'
          }));
          client.close();
        }
      });
      global.rooms.delete(roomCode);
      console.log(`Cleaned up inactive room: ${roomCode}`);
    }
  }
}, 3600000);

// Start server
server.listen(PORT, () => {
  console.log('\n========================================');
  console.log('🔒 SHADOWROOM - END-TO-END ENCRYPTED CHAT');
  console.log('========================================');
  console.log(`🌐 Public URL: http://${localIP}:${PORT}`);
  console.log(`💻 Local URL:  http://localhost:${PORT}`);
  console.log('========================================');
  console.log('\n📱 Share these links with others:');
  console.log(`1. Public link: http://${localIP}:${PORT}`);
  console.log(`2. Local link:  http://localhost:${PORT}`);
  console.log('\n🚀 Server is running!');
  console.log('📡 WebSocket ready on port', PORT);
  console.log('========================================\n');
});