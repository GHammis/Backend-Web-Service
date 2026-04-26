const dns = require('node:dns/promises');

// Force Node.js to use Google's DNS
dns.setServers(['8.8.8.8', '8.8.4.4']);

const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto') //we will generate secure random session IDs with this

const { MongoClient } = require('mongodb');
require('dotenv').config();

// Helper to parse cookies from headers
function parseCookies(request) {
    const list = {};
    const rc = request.headers.cookie;
    rc && rc.split(';').forEach(cookie => {
        const parts = cookie.split('=');
        list[parts.shift().trim()] = decodeURI(parts.join('='));
    });
    return list;
}

// Session store and management
const sessions = {};
const SESSION_MAX_AGE = 60 * 60 * 1000;

function getSession(sessionId) {
    if (!sessionId) return null;
    const session = sessions[sessionId];
    if (!session) return null;

    if (Date.now() - session.createdAt > SESSION_MAX_AGE) {
        delete sessions[sessionId];
        return null;
    }
    return session;
}

// //User instantiation
// const USERS = [
//     {
//         'username': 'admin',
//         'password': 'password123'
//     },
//     {
//         'username': 'gage',
//         'password': 'gage'
//     }
// ];

// in env file
// MONGO_URI="mongodb+srv://bibek:upadhayay@cluster0.jazwelx.mongodb.net/?
//retryWrites=true&w=majority&authMechanism=DEFAULT"

const uri = process.env.MONGO_URI;
const client = new MongoClient(uri);
// Connect once when the server starts, reuse the connection
let booksCollection;

async function connectDB() {
	try {
		await client.connect();
		booksCollection = client.db('bookDatabase').collection('bookCollection');
		console.log('Connected to MongoDB');
	} catch (e) {
		console.error('MongoDB connection failed:', e);
		process.exit(1);
	}
}

const server = http.createServer((req, res) => {
	if (req.url === '/') {
    const cookies = parseCookies(req);
    const session = getSession(cookies.sessionId);

    if (session) {
        fs.readFile(path.join(__dirname, 'public', 'index.html'), (err, content) => {
            if (err) throw err;
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(content);
        });
    } else {
        // Redirect the browser to /login so the URL changes
        res.writeHead(302, { 'Location': '/login' });
        res.end();
    }
} else if (req.url === '/login' && req.method === 'GET') {
    //Reads the login page file
    fs.readFile(path.join(__dirname, 'public', 'login.html'), (err, content) => {
        if (err) throw err;
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(content);
    });
}
	else if (req.url === '/login' && req.method === 'POST') {
		let body = '';
		req.on('data', chunk => { body += chunk; });
		req.on('end', async () => {
			try {
				const { username, password } = JSON.parse(body);
				// Search the USERS array we defined earlier
				const user = await client.db('bookDatabase').collection('users').findOne({ 
					username: username, 
					password: password 
					});

				if (user) {
					const sessionId = crypto.randomBytes(32).toString('hex');
					sessions[sessionId] = { username: user.username, createdAt: Date.now() };

					res.writeHead(200, {
						'Set-Cookie': `sessionId=${sessionId}; HttpOnly; Path=/; Max-Age=${SESSION_MAX_AGE / 1000}`,
						'Content-Type': 'application/json'
					});
					res.end(JSON.stringify({ success: true })); // Sends the response!
				} else {
					res.writeHead(401, { 'Content-Type': 'application/json' });
					res.end(JSON.stringify({ error: "Invalid username or password" })); // Sends the response!
				}
			} catch (err) {
				res.writeHead(400, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify({ error: "Invalid JSON data" }));
			}
		});
	}
	else if (req.url === '/about') {
		fs.readFile(path.join(__dirname, 'public', 'about.html'), (err, content) => {
			if (err) throw err;
			res.writeHead(200, { 'Content-Type': 'text/html' });
			res.end(content);
		});
	} 
	else if (req.url === '/api' && req.method === 'GET') {
		// helper to normalize and send a flat array of books
		const sendPayload = (payload) => {
			const normalized = (Array.isArray(payload) ? payload : [])
				.map((b) => ({
					...b,
					title: b.title || b.name || 'Untitled',
					author: b.author || '',
					year: b.year !== undefined ? Number(b.year) : b.year,
				}));
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify(normalized));
		};
		// Fetch from MongoDB and flatten results (unwrap any `books` arrays)
		booksCollection
			.find({})
			.toArray()
			.then((results) => {
				let payload = [];
				results.forEach((item) => {
					if (Array.isArray(item.books)) payload = payload.concat(item.books);
					else payload.push(item);
				});
				console.log('GET /api — serving Mongo payload count=', payload.length);
				if (payload.length > 0) console.log('first item from Mongo payload:', payload[0]);
				sendPayload(payload);
			})
			.catch((err) => {
				res.writeHead(500, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify({ error: 'Failed to fetch books' }));
			});
		
	} 
	else if (req.url === '/api' && req.method === 'POST') {
		let body = '';
		req.on('data', (chunk) => {
			body += chunk;
		});
		req.on('end', () => {
			const book = JSON.parse(body);
			booksCollection
				.insertOne(book)
				.then((result) => {
					res.writeHead(201, { 'Content-Type': 'application/json' });
					res.end(JSON.stringify(result));
				})
				.catch((err) => {
					res.writeHead(500, { 'Content-Type': 'application/json' });
					res.end(JSON.stringify({ error: 'Failed to add book' }));
				});
		});
	} 
	else if (req.url.startsWith('/api/') && req.method === 'PUT') {
    // Get the ID from URL and convert to Number to match your DB type
    const id = Number(req.url.split('/')[2]);

    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
        try {
            const updates = JSON.parse(body);
            
            // We search for the custom 'id' field, not '_id'
            booksCollection.updateOne(
                { id: id }, 
                { $set: updates }
            ).then(result => {
                console.log(`Updating ID ${id}:`, result);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(result));
            }).catch(err => {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: "Database update failed" }));
            });
        } catch (e) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: "Invalid JSON" }));
        }
    });
	} else if (req.url.startsWith('/api/') && req.method === 'DELETE') {
    const id = Number(req.url.split('/')[2]); // Get ID and convert to Number
    booksCollection
        .deleteOne({ id: id }) // Filter by your custom numeric id
        .then((result) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
        })
        .catch((err) => {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Failed to delete' }));
        });
	}
	//halting unauthorized access from entering api
	else if (req.url.startsWith('/api')) {
    const cookies = parseCookies(req);
    if (!getSession(cookies.sessionId)) {
        res.writeHead(401);
        return res.end(JSON.stringify({ error: "Unauthorized" }));
    }
	}
});

const PORT = process.env.PORT || 5959;
// Connect to DB first, then start the server
connectDB().then(() => {
	server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
});
