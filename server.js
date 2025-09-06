// server.js - Ultra-simple backend for Railway deployment
const express = require('express');
const admin = require('firebase-admin');

const app = express();
app.use(express.json());

// Initialize Firebase Admin SDK using environment variable
const serviceAccount = JSON.parse(process.env.FIREBASE_KEY || '{}');
admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

// Simple in-memory storage
const users = new Map();

// Health check
app.get('/', (req, res) => {
  res.json({ 
    status: 'Supply Monitor Running!', 
    users: users.size,
    time: new Date().toISOString()
  });
});

// Sync data from app
app.post('/api/sync-supply-data', async (req, res) => {
  const { fcm_token, water_percent, food_percent, notifications_enabled } = req.body;
  
  if (!fcm_token) return res.status(400).json({ error: 'No token' });

  // Store user data
  users.set(fcm_token, {
    water: water_percent || 100,
    food: food_percent || 100,
    enabled: notifications_enabled || false,
    lastCheck: new Date()
  });

  // Check immediately if levels are low
  await checkUser(fcm_token);
  
  res.json({ success: true });
});

// Background check from WorkManager
app.post('/api/background-check', async (req, res) => {
  const { fcm_token, water_percent, food_percent } = req.body;
  
  if (fcm_token) {
    const user = users.get(fcm_token) || {};
    users.set(fcm_token, {
      ...user,
      water: water_percent || 100,
      food: food_percent || 100,
      lastCheck: new Date()
    });
    
    await checkUser(fcm_token);
  }
  
  res.json({ success: true });
});

// Stop monitoring
app.post('/api/stop-monitoring', (req, res) => {
  const { fcm_token } = req.body;
  if (fcm_token) users.delete(fcm_token);
  res.json({ success: true });
});

// Check single user and send notification if needed
async function checkUser(fcmToken) {
  const user = users.get(fcmToken);
  if (!user || !user.enabled) return;

  const waterLow = (user.water || 0) < 30;
  const foodLow = (user.food || 0) < 30;

  if (!waterLow && !foodLow) return;

  // Don't spam - check if last notification was less than 5 minutes ago
  const now = new Date();
  if (user.lastNotification && (now - user.lastNotification) < 5 * 60 * 1000) return;

  try {
    let title = "Supply Alert";
    let body = "";
    
    if (waterLow && foodLow) {
      body = `Water (${Math.round(user.water)}%) and Food (${Math.round(user.food)}%) are low!`;
    } else if (waterLow) {
      body = `Water supply is low (${Math.round(user.water)}%)`;
    } else {
      body = `Food supply is low (${Math.round(user.food)}%)`;
    }

    await admin.messaging().send({
      token: fcmToken,
      notification: { title, body },
      android: {
        priority: 'high',
        notification: {
          channelId: 'supply_alerts',
          priority: 'high'
        }
      }
    });

    // Update last notification time
    user.lastNotification = now;
    users.set(fcmToken, user);
    
    console.log(`✅ Sent notification: ${body}`);
  } catch (error) {
    console.error('❌ Notification error:', error.message);
    // Remove invalid tokens
    if (error.code?.includes('registration-token-not-registered')) {
      users.delete(fcmToken);
    }
  }
}

// Check all users every 5 minutes
setInterval(async () => {
  console.log(`🔍 Checking ${users.size} users...`);
  for (const [token] of users.entries()) {
    await checkUser(token);
  }
}, 5 * 60 * 1000); // 5 minutes

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
});

module.exports = app;