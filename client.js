class ShadowRoomClient {
  constructor() {
    this.socket = null;
    this.cryptoKey = null;
    this.joined = false;
    this.userName = '';
    this.roomCode = '';
    this.roomKey = '';
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 5;
    this.reconnectDelay = 2000;
    this.isTyping = false;
    this.typingTimeout = null;
    this.pingInterval = null;
    
    this.initializeElements();
    this.bindEvents();
    this.connect();
    this.checkUrlForInvite();
  }
  
  initializeElements() {
    this.statusEl = document.getElementById('status');
    this.warnEl = document.getElementById('warning');
    this.inviteInput = document.getElementById('invite');
    this.joinBtn = document.getElementById('joinBtn');
    this.chat = document.getElementById('chat');
    this.footer = document.querySelector('footer');
    this.msgInput = document.getElementById('msg');
    this.sendBtn = document.getElementById('send');
    this.destroyBtn = document.getElementById('destroy');
    this.exitScreen = document.getElementById('exitScreen');
    this.appContainer = document.getElementById('app');
    this.loading = document.getElementById('loading');
    
    // Create UI elements for sharing
    this.createShareUI();
  }
  
  createShareUI() {
    // Create share modal
    const modalHTML = `
      <div id="shareModal" style="display:none;position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.8);z-index:1000;justify-content:center;align-items:center;">
        <div style="background:white;padding:30px;border-radius:15px;max-width:500px;width:90%;">
          <h2 style="margin-bottom:20px;">Share Chat Room</h2>
          <div id="shareOptions"></div>
          <div style="margin-top:20px;text-align:center;">
            <button onclick="document.getElementById('shareModal').style.display='none'" style="padding:10px 20px;background:#667eea;color:white;border:none;border-radius:5px;cursor:pointer;">Close</button>
          </div>
        </div>
      </div>
    `;
    
    document.body.insertAdjacentHTML('beforeend', modalHTML);
  }
  
  bindEvents() {
    this.joinBtn.onclick = () => this.joinRoom();
    this.sendBtn.onclick = () => this.sendMessage();
    this.destroyBtn.onclick = () => this.voteToDestroy();
    
    this.msgInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') this.sendMessage();
    });
    
    this.msgInput.addEventListener('input', () => {
      this.handleTyping();
    });
    
    this.inviteInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') this.joinRoom();
    });
    
    setTimeout(() => {
      this.inviteInput.focus();
    }, 500);
  }
  
  checkUrlForInvite() {
    const path = window.location.pathname;
    
    // Check for /room/CODE:KEY format
    if (path.includes('/room/')) {
      const invite = path.split('/room/')[1];
      if (invite && invite.includes(':')) {
        this.inviteInput.value = invite;
        this.showNotification('📋 Invite detected in URL. Click JOIN to connect.');
      }
    }
    
    // Check for /join/CODE:KEY format
    if (path.includes('/join/')) {
      const invite = path.split('/join/')[1];
      if (invite && invite.includes(':')) {
        this.inviteInput.value = invite;
        this.showNotification('📋 Invite detected in URL. Click JOIN to connect.');
      }
    }
    
    // Check for URL parameters
    const urlParams = new URLSearchParams(window.location.search);
    const inviteParam = urlParams.get('invite');
    if (inviteParam && inviteParam.includes(':')) {
      this.inviteInput.value = inviteParam;
      this.showNotification('📋 Invite detected in URL. Click JOIN to connect.');
    }
  }
  
  async connect() {
    const host = window.location.host;
    const protocol = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
    
    this.updateStatus('CONNECTING...');
    this.showLoading(true);
    
    try {
      this.socket = new WebSocket(`${protocol}${host}`);
      
      this.socket.onopen = () => {
        this.updateStatus('CONNECTED');
        this.reconnectAttempts = 0;
        this.showLoading(false);
        this.setupPing();
        
        if (this.joined && this.roomCode && this.roomKey) {
          setTimeout(() => this.rejoinRoom(), 500);
        }
      };
      
      this.socket.onerror = (error) => {
        console.error('WebSocket error:', error);
        this.updateStatus('CONNECTION ERROR');
      };
      
      this.socket.onclose = (event) => {
        console.log('WebSocket closed:', event.code, event.reason);
        this.cleanupPing();
        
        if (this.joined) {
          this.updateStatus('RECONNECTING...');
          this.scheduleReconnect();
        } else {
          this.updateStatus('DISCONNECTED');
        }
      };
      
      this.socket.onmessage = (e) => this.handleMessage(e);
      
    } catch (error) {
      console.error('Connection failed:', error);
      this.updateStatus('CONNECTION FAILED');
      this.scheduleReconnect();
    }
  }
  
  setupPing() {
    this.pingInterval = setInterval(() => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({ type: 'ping' }));
      }
    }, 30000);
  }
  
  cleanupPing() {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }
  
  scheduleReconnect() {
    if (this.reconnectAttempts < this.maxReconnectAttempts) {
      this.reconnectAttempts++;
      const delay = this.reconnectDelay * Math.pow(1.5, this.reconnectAttempts - 1);
      
      setTimeout(() => {
        if (this.joined) {
          console.log(`Reconnection attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts}`);
          this.connect();
        }
      }, delay);
    } else {
      this.updateStatus('PERMANENTLY DISCONNECTED');
      if (this.joined) {
        this.addSystemMessage('⚠️ Connection lost. Please refresh the page.');
      }
    }
  }
  
  async createRoom() {
    try {
      this.showLoading(true);
      this.updateStatus('CREATING ROOM...');
      
      const response = await fetch('/api/create-room', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      
      if (!response.ok) throw new Error('Failed to create room');
      
      const data = await response.json();
      
      if (data.success) {
        this.roomCode = data.room;
        this.roomKey = data.key;
        this.inviteInput.value = data.invite;
        
        // Show share options
        this.showShareOptions(data);
        
        // Auto-join the created room
        await this.joinRoom();
      }
      
    } catch (error) {
      console.error('Room creation error:', error);
      this.updateStatus('ROOM CREATION FAILED');
      this.showNotification('❌ Failed to create room. Please try again.');
    } finally {
      this.showLoading(false);
    }
  }
  
  showShareOptions(data) {
    const modal = document.getElementById('shareModal');
    const shareOptions = document.getElementById('shareOptions');
    
    const optionsHTML = `
      <div style="margin-bottom:20px;">
        <h3>Share this room with someone:</h3>
        
        <div style="background:#f5f5f5;padding:15px;border-radius:8px;margin:10px 0;">
          <strong>Invite Code:</strong>
          <div style="background:white;padding:10px;margin:5px 0;border-radius:5px;font-family:monospace;word-break:break-all;">
            ${data.invite}
          </div>
          <button onclick="navigator.clipboard.writeText('${data.invite}').then(() => alert('Copied!'))" 
                  style="padding:8px 15px;background:#667eea;color:white;border:none;border-radius:5px;cursor:pointer;width:100%;">
            📋 Copy Invite Code
          </button>
        </div>
        
        <div style="background:#f5f5f5;padding:15px;border-radius:8px;margin:10px 0;">
          <strong>Public Link (for other devices on your network):</strong>
          <div style="background:white;padding:10px;margin:5px 0;border-radius:5px;font-family:monospace;word-break:break-all;">
            ${data.shareLinks.network}
          </div>
          <button onclick="navigator.clipboard.writeText('${data.shareLinks.network}').then(() => alert('Copied!'))" 
                  style="padding:8px 15px;background:#667eea;color:white;border:none;border-radius:5px;cursor:pointer;width:100%;">
            📋 Copy Public Link
          </button>
        </div>
        
        <div style="background:#f5f5f5;padding:15px;border-radius:8px;margin:10px 0;">
          <strong>Local Link (for this device):</strong>
          <div style="background:white;padding:10px;margin:5px 0;border-radius:5px;font-family:monospace;word-break:break-all;">
            ${data.shareLinks.local}
          </div>
          <button onclick="navigator.clipboard.writeText('${data.shareLinks.local}').then(() => alert('Copied!'))" 
                  style="padding:8px 15px;background:#667eea;color:white;border:none;border-radius:5px;cursor:pointer;width:100%;">
            📋 Copy Local Link
          </button>
        </div>
        
        <div style="text-align:center;margin-top:20px;">
          <img src="${data.qrCode}" alt="QR Code" style="width:150px;height:150px;">
          <p style="font-size:12px;color:#666;">Scan to join on mobile</p>
        </div>
      </div>
    `;
    
    shareOptions.innerHTML = optionsHTML;
    modal.style.display = 'flex';
  }
  
  async joinRoom() {
    const raw = this.inviteInput.value.trim();
    
    if (!raw.includes(':')) {
      this.updateStatus('INVALID INVITE FORMAT');
      this.showNotification('Please use format: ROOM:KEY or paste a share link');
      return;
    }
    
    const [roomCode, key] = raw.split(':');
    
    if (!roomCode || !key) {
      this.updateStatus('INVALID INVITE');
      return;
    }
    
    try {
      this.showLoading(true);
      this.updateStatus('JOINING ROOM...');
      
      // Store room info
      this.roomCode = roomCode;
      this.roomKey = key;
      
      // Derive encryption key
      this.cryptoKey = await this.deriveKey(key);
      
      // Wait for WebSocket connection
      if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
        await new Promise((resolve, reject) => {
          const checkInterval = setInterval(() => {
            if (this.socket && this.socket.readyState === WebSocket.OPEN) {
              clearInterval(checkInterval);
              resolve();
            } else if (this.socket && this.socket.readyState === WebSocket.CLOSED) {
              clearInterval(checkInterval);
              reject(new Error('WebSocket closed'));
            }
          }, 100);
          
          setTimeout(() => {
            clearInterval(checkInterval);
            reject(new Error('Connection timeout'));
          }, 5000);
        });
      }
      
      // Send join request
      this.socket.send(JSON.stringify({
        type: 'join',
        code: roomCode,
        key: key
      }));
      
      this.joined = true;
      
      // Update URL for shareable link
      const newUrl = `/room/${roomCode}:${key}`;
      window.history.pushState({}, '', newUrl);
      
      // Generate share button
      this.generateShareButton();
      
    } catch (error) {
      console.error('Join error:', error);
      this.updateStatus('JOIN FAILED');
      this.showNotification('❌ Failed to join room. Check your connection.');
      this.showLoading(false);
    }
  }
  
  async rejoinRoom() {
    if (!this.roomCode || !this.roomKey) return;
    
    try {
      this.socket.send(JSON.stringify({
        type: 'join',
        code: this.roomCode,
        key: this.roomKey
      }));
    } catch (error) {
      console.error('Rejoin error:', error);
    }
  }
  
  generateShareButton() {
    // Remove existing share button
    const existingBtn = document.getElementById('shareRoomBtn');
    if (existingBtn) existingBtn.remove();
    
    // Create share button
    const shareBtn = document.createElement('button');
    shareBtn.id = 'shareRoomBtn';
    shareBtn.innerHTML = '📤 Share Room';
    shareBtn.style.cssText = `
      position: absolute;
      top: 10px;
      right: 10px;
      padding: 8px 15px;
      background: #4CAF50;
      color: white;
      border: none;
      border-radius: 5px;
      cursor: pointer;
      font-size: 14px;
      z-index: 100;
    `;
    
    shareBtn.onclick = () => {
      this.showShareModal();
    };
    
    document.body.appendChild(shareBtn);
  }
  
  showShareModal() {
    if (!this.roomCode || !this.roomKey) return;
    
    const modal = document.getElementById('shareModal');
    const shareOptions = document.getElementById('shareOptions');
    
    const invite = `${this.roomCode}:${this.roomKey}`;
    const localLink = `${window.location.origin}/room/${invite}`;
    
    // Try to get network IP for shareable link
    fetch('/api/create-room')
      .then(res => res.json())
      .then(data => {
        const networkLink = data.shareLinks?.network || localLink;
        
        const optionsHTML = `
          <div style="margin-bottom:20px;">
            <h3>Share this room:</h3>
            
            <div style="background:#f5f5f5;padding:15px;border-radius:8px;margin:10px 0;">
              <strong>Invite Code:</strong>
              <div style="background:white;padding:10px;margin:5px 0;border-radius:5px;font-family:monospace;word-break:break-all;">
                ${invite}
              </div>
              <button onclick="navigator.clipboard.writeText('${invite}').then(() => {
                const btn = this; btn.textContent='✅ Copied!'; setTimeout(() => btn.textContent='📋 Copy Invite Code', 2000);
              })" 
                      style="padding:8px 15px;background:#667eea;color:white;border:none;border-radius:5px;cursor:pointer;width:100%;">
                📋 Copy Invite Code
              </button>
            </div>
            
            <div style="background:#f5f5f5;padding:15px;border-radius:8px;margin:10px 0;">
              <strong>Share Link:</strong>
              <div style="background:white;padding:10px;margin:5px 0;border-radius:5px;font-family:monospace;word-break:break-all;">
                ${localLink}
              </div>
              <button onclick="navigator.clipboard.writeText('${localLink}').then(() => {
                const btn = this; btn.textContent='✅ Copied!'; setTimeout(() => btn.textContent='📋 Copy Link', 2000);
              })" 
                      style="padding:8px 15px;background:#667eea;color:white;border:none;border-radius:5px;cursor:pointer;width:100%;">
                📋 Copy Link
              </button>
            </div>
            
            <div style="text-align:center;margin-top:20px;">
              <img src="/api/qr/${encodeURIComponent(localLink)}" alt="QR Code" style="width:150px;height:150px;">
              <p style="font-size:12px;color:#666;">Scan to join on mobile</p>
            </div>
          </div>
        `;
        
        shareOptions.innerHTML = optionsHTML;
        modal.style.display = 'flex';
      })
      .catch(() => {
        // Fallback if API fails
        const optionsHTML = `
          <div style="margin-bottom:20px;">
            <h3>Share this room:</h3>
            <div style="background:#f5f5f5;padding:15px;border-radius:8px;">
              <strong>Invite Code:</strong>
              <div style="background:white;padding:10px;margin:5px 0;border-radius:5px;font-family:monospace;">
                ${invite}
              </div>
              <button onclick="navigator.clipboard.writeText('${invite}')" 
                      style="padding:8px 15px;background:#667eea;color:white;border:none;border-radius:5px;cursor:pointer;width:100%;">
                Copy Invite Code
              </button>
            </div>
          </div>
        `;
        
        shareOptions.innerHTML = optionsHTML;
        modal.style.display = 'flex';
      });
  }
  
  async sendMessage() {
    const text = this.msgInput.value.trim();
    if (!text || !this.cryptoKey) return;
    
    this.addMessage('YOU', text, 'me');
    
    try {
      const payload = await this.encrypt(text);
      
      this.socket.send(JSON.stringify({
        type: 'message',
        payload: payload
      }));
      
      this.msgInput.value = '';
      this.handleTyping(false);
      
    } catch (error) {
      console.error('Send error:', error);
      this.addSystemMessage('⚠️ Failed to send message. Please try again.');
    }
  }
  
  handleTyping(isTyping = true) {
    if (!this.joined || !this.userName) return;
    
    if (isTyping) {
      if (!this.isTyping) {
        this.isTyping = true;
        this.socket.send(JSON.stringify({
          type: 'typing',
          isTyping: true
        }));
      }
      
      if (this.typingTimeout) {
        clearTimeout(this.typingTimeout);
      }
      
      this.typingTimeout = setTimeout(() => {
        this.handleTyping(false);
      }, 1000);
      
    } else if (this.isTyping) {
      this.isTyping = false;
      this.socket.send(JSON.stringify({
        type: 'typing',
        isTyping: false
      }));
    }
  }
  
  async voteToDestroy() {
    if (!confirm('Are you sure you want to vote to destroy this session?\n\nAll participants must agree to terminate.\nAll messages will be permanently deleted.')) {
      return;
    }
    
    this.socket.send(JSON.stringify({ type: 'destroy-vote' }));
    this.addSystemMessage('🗳️ You voted to destroy the session. Waiting for other participant...');
  }
  
  async handleMessage(event) {
    try {
      const message = JSON.parse(event.data);
      
      switch (message.type) {
        case 'connected':
          this.updateStatus('READY');
          break;
          
        case 'welcome':
          this.userName = message.name;
          this.showChatUI();
          this.addSystemMessage(`👋 Welcome ${this.userName}! You're now connected.`);
          this.addSystemMessage(`👥 ${message.participants}/2 participants in room`);
          this.addSystemMessage(`🔑 Room: ${message.roomCode}`);
          this.showLoading(false);
          break;
          
        case 'message':
          const decryptedText = await this.decrypt(message.payload);
          if (decryptedText) {
            this.addMessage(message.name, decryptedText, 'other');
          }
          break;
          
        case 'participant-joined':
          this.addSystemMessage(`👤 ${message.name} has joined the chat`);
          break;
          
        case 'participant-left':
          this.addSystemMessage(`👋 ${message.name} has left the chat`);
          break;
          
        case 'typing':
          this.showTypingIndicator(message.name, message.isTyping);
          break;
          
        case 'vote-cast':
          this.addSystemMessage(`🗳️ Destroy vote: ${message.votes}/${message.required} participants`);
          break;
          
        case 'destroy':
          this.addSystemMessage(`💥 ${message.message}`);
          setTimeout(() => this.terminateSession(), 2000);
          break;
          
        case 'session-expired':
          this.addSystemMessage(`⏰ ${message.message}`);
          setTimeout(() => this.terminateSession(), 3000);
          break;
          
        case 'error':
          this.addSystemMessage(`❌ Error: ${message.message}`);
          this.showLoading(false);
          
          if (message.message.includes('full') || message.message.includes('Invalid')) {
            this.resetToJoinScreen();
          }
          break;
          
        case 'pong':
          break;
      }
      
    } catch (error) {
      console.error('Error handling message:', error);
    }
  }
  
  // CRYPTO FUNCTIONS
  async deriveKey(secret) {
    const enc = new TextEncoder();
    const base = await crypto.subtle.importKey(
      "raw", enc.encode(secret), "PBKDF2", false, ["deriveKey"]
    );
    
    return crypto.subtle.deriveKey(
      { 
        name: "PBKDF2", 
        salt: enc.encode("shadowroom-salt"), 
        iterations: 100000, 
        hash: "SHA-256" 
      },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }
  
  async encrypt(text) {
    if (!this.cryptoKey) throw new Error("No encryption key");
    
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new TextEncoder().encode(text);
    const cipher = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv }, 
      this.cryptoKey, 
      data
    );
    
    return { 
      iv: Array.from(iv), 
      data: Array.from(new Uint8Array(cipher)) 
    };
  }
  
  async decrypt(payload) {
    if (!this.cryptoKey) {
      this.showWarning();
      return null;
    }
    
    try {
      const plain = await crypto.subtle.decrypt(
        { 
          name: "AES-GCM", 
          iv: new Uint8Array(payload.iv) 
        },
        this.cryptoKey,
        new Uint8Array(payload.data)
      );
      
      return new TextDecoder().decode(plain);
      
    } catch (error) {
      console.error('Decryption error:', error);
      this.showWarning();
      return null;
    }
  }
  
  // UI FUNCTIONS
  showChatUI() {
    this.chat.style.display = 'block';
    this.footer.style.display = 'flex';
    document.getElementById('join').style.display = 'none';
    
    setTimeout(() => {
      this.msgInput.focus();
    }, 100);
  }
  
  resetToJoinScreen() {
    this.joined = false;
    this.cryptoKey = null;
    this.userName = '';
    
    setTimeout(() => {
      this.chat.style.display = 'none';
      this.footer.style.display = 'none';
      document.getElementById('join').style.display = 'flex';
      this.inviteInput.focus();
    }, 1000);
  }
  
  addMessage(name, text, type) {
    const messageEl = document.createElement('div');
    messageEl.className = `message ${type}`;
    
    const timestamp = new Date().toLocaleTimeString([], { 
      hour: '2-digit', 
      minute: '2-digit' 
    });
    
    messageEl.innerHTML = `
      <div class="message-header">
        <span>${name}</span>
        <span>${timestamp}</span>
      </div>
      <div class="message-text">${this.escapeHtml(text)}</div>
    `;
    
    this.chat.appendChild(messageEl);
    this.chat.scrollTop = this.chat.scrollHeight;
  }
  
  addSystemMessage(text) {
    const messageEl = document.createElement('div');
    messageEl.className = 'system-message';
    messageEl.textContent = text;
    
    this.chat.appendChild(messageEl);
    this.chat.scrollTop = this.chat.scrollHeight;
  }
  
  showTypingIndicator(name, isTyping) {
    const existing = document.querySelector('.typing-indicator');
    if (existing) existing.remove();
    
    if (isTyping) {
      const typingEl = document.createElement('div');
      typingEl.className = 'typing-indicator';
      typingEl.innerHTML = `
        <div class="dots">
          <span class="dot"></span>
          <span class="dot"></span>
          <span class="dot"></span>
        </div>
        ${name} is typing...
      `;
      
      this.chat.appendChild(typingEl);
      this.chat.scrollTop = this.chat.scrollHeight;
    }
  }
  
  terminateSession() {
    this.exitScreen.style.display = 'flex';
    this.appContainer.style.display = 'none';
    
    // Remove share button
    const shareBtn = document.getElementById('shareRoomBtn');
    if (shareBtn) shareBtn.remove();
    
    // Clear data
    this.joined = false;
    this.cryptoKey = null;
    this.userName = '';
    this.chat.innerHTML = '';
    
    if (this.socket) {
      this.socket.close();
    }
  }
  
  updateStatus(text) {
    this.statusEl.textContent = `STATUS: ${text}`;
  }
  
  showWarning() {
    this.warnEl.style.display = 'block';
    setTimeout(() => {
      this.warnEl.style.display = 'none';
    }, 5000);
  }
  
  showLoading(show) {
    this.loading.style.display = show ? 'flex' : 'none';
  }
  
  showNotification(message) {
    // Remove existing notification
    const existing = document.getElementById('notification');
    if (existing) existing.remove();
    
    const notification = document.createElement('div');
    notification.id = 'notification';
    notification.className = 'notification';
    notification.textContent = message;
    
    document.body.appendChild(notification);
    
    setTimeout(() => {
      if (notification.parentNode) {
        notification.remove();
      }
    }, 3000);
  }
  
  escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }
}

// Initialize the application
window.addEventListener('DOMContentLoaded', () => {
  window.shadowRoom = new ShadowRoomClient();
  
  // Add create room button event
  document.querySelector('.btn-secondary').addEventListener('click', () => {
    window.shadowRoom.createRoom();
  });
});