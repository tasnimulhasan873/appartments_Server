const express = require("express");
const cors = require("cors");
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");
const dotenv = require("dotenv");
dotenv.config();
const Stripe = require("stripe");
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const admin = require("firebase-admin");

const app = express();
const port = process.env.PORT || 3000;

const allowedOrigins = [
  "http://localhost:5175",
  "http://localhost:5173",
  "http://localhost:3000",
  "http://localhost:5174",
  "https://apartmentp12.web.app",
  "https://apartmentp12.firebaseapp.com"
];

app.use(
  cors({
    origin: function (origin, callback) {
      // Allow requests with no origin (like mobile apps or curl requests)
      if (!origin) return callback(null, true);

      // Check if the origin is in the allowed origins list
      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      // Allow localhost with any port for development
      if (origin.startsWith('http://localhost:') || origin.startsWith('https://localhost:')) {
        return callback(null, true);
      }

      console.log('Blocked origin:', origin);
      return callback(new Error("Not allowed by CORS"));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
  })
);

app.use(express.json());
const uri = process.env.MONGODB_URI;

// firebase admin sdk
const base64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;

const serviceAccount = JSON.parse(
  Buffer.from(base64, "base64").toString("utf8")
);
admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

// secure middleware
const verifyFBToken = async (req, res, next) => {
  const authHeader = req.headers.authorization; // lowercase!
  if (!authHeader) {
    return res.status(401).send({ message: "unauthorized access, no token" });
  }
  const token = authHeader.split(" ")[1];
  if (!token) {
    return res
      .status(401)
      .send({ message: "unauthorized access, token missing" });
  }
  try {
    const decoded = await admin.auth().verifyIdToken(token);
    req.decoded = decoded;
    next();
  } catch (error) {
    console.error(error);
    return res.status(403).send({ message: "forbidden access" });
  }
};

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

async function run() {
  try {
    // await client.connect();

    const db = client.db("flat_rentBD");
    // Define collections
    const usersCollection = db.collection("users");
    const apartmentsC = db.collection("apartmentsCollection");
    const agreementsCollection = db.collection("agreementsCollection");
    const announcementsCollection = db.collection("announcementsCollection");
    const couponsCollection = db.collection("coupons");
    const paymentsCollection = db.collection("paymentsCollection");
    const systemSettingsCollection = db.collection("systemSettings");


    // Middleware to verify Admin role ONLY
    const verifyAdmin = async (req, res, next) => {
      const email = req.decoded.email;
      const user = await usersCollection.findOne({ email });
      if (user && user.role === "admin") {
        next();
      } else {
        return res
          .status(403)
          .json({ message: "Forbidden access: admin only" });
      }
    };

    // Middleware to verify Member role ONLY
    const verifyMember = async (req, res, next) => {
      const email = req.decoded.email;
      const user = await usersCollection.findOne({ email });
      if (user && user.role === "member") {
        next();
      } else {
        return res
          .status(403)
          .json({ message: "Forbidden access: member only" });
      }
    };

    // Middleware to verify any logged-in user (any role)
    const verifyUser = async (req, res, next) => {
      const email = req.decoded.email;
      const user = await usersCollection.findOne({ email });
      if (user) {
        next();
      } else {
        return res
          .status(401)
          .json({ message: "Unauthorized: user not found" });
      }
    };

    // Create PaymentIntent
    app.post("/create-payment-intent", verifyFBToken, verifyMember, async (req, res) => {
      try {
        const { amount } = req.body;

        if (!amount || amount <= 0) {
          return res.status(400).json({ message: "Invalid amount" });
        }

        const paymentIntent = await stripe.paymentIntents.create({
          amount,
          currency: "usd",
          payment_method_types: ["card"],
        });

        res.status(200).json({ clientSecret: paymentIntent.client_secret });
      } catch (error) {
        console.error("Error creating payment intent:", error);
        res.status(500).json({ message: "Internal Server Error" });
      }
    });



    // ✅ Save payment info
    app.post("/payments", verifyFBToken, verifyMember, async (req, res) => {
      try {
        const {
          name,
          email,
          floor,
          block,
          apartmentNo,
          rent,
          month,
          paymentDate,
          status,
          transactionId,
        } = req.body;

        if (
          !name ||
          !email ||
          !floor ||
          !block ||
          !apartmentNo ||
          !rent ||
          !month ||
          !paymentDate ||
          !status ||
          !transactionId
        ) {
          return res.status(400).json({ message: "Missing required fields" });
        }

        const paymentDoc = {
          name,
          email,
          floor,
          block,
          apartmentNo,
          rent,
          month,
          paymentDate: new Date(paymentDate),
          status,
          transactionId,
          createdAt: new Date(),
          updatedAt: new Date(),
        };

        const result = await paymentsCollection.insertOne(paymentDoc);

        if (result.insertedId) {
          return res.status(201).json({ insertedId: result.insertedId });
        } else {
          return res
            .status(500)
            .json({ message: "Failed to save payment data" });
        }
      } catch (error) {
        console.error("Error in POST /payments:", error);
        return res.status(500).json({ message: "Internal Server Error" });
      }
    });

    app.get("/payments", verifyFBToken, verifyMember, async (req, res) => {
      try {
        const email = req.query.email;
        if (!email) {
          return res.status(400).send({ message: "Email is required" });
        }

        const payments = await paymentsCollection
          .find({ email })
          .sort({ paymentDate: -1 }) // latest first
          .toArray();

        res.send(payments);
      } catch (error) {
        console.error("Error fetching payments:", error);
        res.status(500).send({ message: "Server Error" });
      }
    });

    // Backend API endpoint (add this to your server file)
    app.get('/users', async (req, res) => {
      try {
        const db = client.db("flat_rentBD");
        const usersCollection = db.collection("users");

        // Get all users with proper fields
        const users = await usersCollection.find({}).toArray();

        console.log(`Found ${users.length} users`);
        res.json(users);
      } catch (error) {
        console.error('Error fetching users:', error);
        res.status(500).json({
          error: 'Failed to fetch users',
          message: error.message
        });
      }
    });

    // Additional endpoints for role management and user deletion

    // Update user role
    app.patch('/users/:id/role', async (req, res) => {
      try {
        const { id } = req.params;
        const { role } = req.body;

        const db = client.db("flat_rentBD");
        const usersCollection = db.collection("users");

        // Validate role
        const validRoles = ['user', 'member', 'admin', 'superAdmin'];
        if (!validRoles.includes(role)) {
          return res.status(400).json({ error: 'Invalid role' });
        }

        const result = await usersCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: { role, updatedAt: new Date() } }
        );

        if (result.matchedCount === 0) {
          return res.status(404).json({ error: 'User not found' });
        }

        res.json({
          message: 'User role updated successfully',
          modifiedCount: result.modifiedCount
        });
      } catch (error) {
        console.error('Error updating user role:', error);
        res.status(500).json({
          error: 'Failed to update user role',
          message: error.message
        });
      }
    });

    // Delete user
    app.delete('/users/:id', async (req, res) => {
      try {
        const { id } = req.params;

        const db = client.db("flat_rentBD");
        const usersCollection = db.collection("users");

        const result = await usersCollection.deleteOne({ _id: new ObjectId(id) });

        if (result.deletedCount === 0) {
          return res.status(404).json({ error: 'User not found' });
        }

        res.json({
          message: 'User deleted successfully',
          deletedCount: result.deletedCount
        });
      } catch (error) {
        console.error('Error deleting user:', error);
        res.status(500).json({
          error: 'Failed to delete user',
          message: error.message
        });
      }
    });

    // Get user by ID
    app.get('/users/:id', async (req, res) => {
      try {
        const { id } = req.params;

        const db = client.db("flat_rentBD");
        const usersCollection = db.collection("users");

        const user = await usersCollection.findOne({ _id: new ObjectId(id) });

        if (!user) {
          return res.status(404).json({ error: 'User not found' });
        }

        res.json(user);
      } catch (error) {
        console.error('Error fetching user:', error);
        res.status(500).json({
          error: 'Failed to fetch user',
          message: error.message
        });
      }
    });

    // Get users with pagination and filtering
    app.get('/users/paginated', async (req, res) => {
      try {
        const { page = 1, limit = 10, role, search } = req.query;

        const db = client.db("flat_rentBD");
        const usersCollection = db.collection("users");

        // Build filter object
        let filter = {};

        if (role && role !== 'all') {
          filter.role = role;
        }

        if (search) {
          filter.$or = [
            { name: { $regex: search, $options: 'i' } },
            { email: { $regex: search, $options: 'i' } }
          ];
        }

        const skip = (parseInt(page) - 1) * parseInt(limit);

        const users = await usersCollection
          .find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(parseInt(limit))
          .toArray();

        const total = await usersCollection.countDocuments(filter);

        res.json({
          users,
          pagination: {
            currentPage: parseInt(page),
            totalPages: Math.ceil(total / parseInt(limit)),
            totalUsers: total,
            hasNext: skip + users.length < total,
            hasPrev: parseInt(page) > 1
          }
        });
      } catch (error) {
        console.error('Error fetching paginated users:', error);
        res.status(500).json({
          error: 'Failed to fetch users',
          message: error.message
        });
      }
    });

    // Get user statistics
    app.get('/users/stats', async (req, res) => {
      try {
        const db = client.db("flat_rentBD");
        const usersCollection = db.collection("users");

        const stats = await usersCollection.aggregate([
          {
            $group: {
              _id: "$role",
              count: { $sum: 1 }
            }
          }
        ]).toArray();

        const totalUsers = await usersCollection.countDocuments({});

        // Format stats
        const roleStats = {
          total: totalUsers,
          superAdmin: 0,
          admin: 0,
          member: 0,
          user: 0
        };

        stats.forEach(stat => {
          if (stat._id) {
            roleStats[stat._id] = stat.count;
          } else {
            roleStats.user += stat.count; // Users without role are treated as 'user'
          }
        });

        res.json(roleStats);
      } catch (error) {
        console.error('Error fetching user stats:', error);
        res.status(500).json({
          error: 'Failed to fetch user statistics',
          message: error.message
        });
      }
    });

    // GET: Get user role by email
    app.get("/users/role/:email", verifyFBToken, async (req, res) => {
      const email = req.params.email;

      try {
        const user = await usersCollection.findOne({ email });

        if (!user) {
          return res.status(404).json({ error: "User not found" });
        }

        res.status(200).json({ role: user.role || "user" });
      } catch (error) {
        console.error("Error fetching user role:", error.message);
        res.status(500).json({ error: "Server error while fetching role" });
      }
    });

    // GET: Fetch apartments by owner email
    app.get('/apartments/owner/:email', async (req, res) => {
      try {
        const { email } = req.params;

        console.log(`Fetching apartments for owner: ${email}`);

        const apartments = await apartmentsC
          .find({ ownerEmail: email })
          .sort({ submitDate: -1 }) // Latest first
          .toArray();

        console.log(`Found ${apartments.length} apartments for ${email}`);
        res.json(apartments);
      } catch (error) {
        console.error('Error fetching apartments by owner:', error);
        res.status(500).json({
          error: 'Failed to fetch apartments',
          message: error.message
        });
      }
    });

    // Backend API endpoint for filtering apartments
    app.get('/apartments', async (req, res) => {
      try {
        const {
          search,
          city,
          area,
          flatType,
          minRent,
          maxRent,
          bedrooms,
          sortBy,
          page = 1,
          limit = 12,
          isAvailable
        } = req.query;

        // Build the match query with proper $and structure
        let matchQuery = {};
        let conditions = [];

        // Always filter for available apartments unless explicitly set to false
        if (isAvailable === 'false') {
          conditions.push({ isAvailable: false });
        } else {
          // Default behavior: only show available apartments
          conditions.push({ isAvailable: true });
        }

        // Basic filters
        if (search) {
          conditions.push({
            $or: [
              { buildingName: { $regex: search, $options: 'i' } },
              { area: { $regex: search, $options: 'i' } },
              { city: { $regex: search, $options: 'i' } },
              { description: { $regex: search, $options: 'i' } }
            ]
          });
        }

        if (city) conditions.push({ city: city });
        if (area) conditions.push({ area: area });

        // Enhanced flat type filtering with proper $or handling
        if (flatType) {
          let flatTypeCondition;
          switch (flatType) {
            case 'family':
              flatTypeCondition = {
                $or: [
                  { flatType: 'family' },
                  { flatType: 'familyOrBachelorMale' },
                  { flatType: 'familyOrBachelorFemale' }
                ]
              };
              break;

            case 'bachelorMale':
              flatTypeCondition = {
                $or: [
                  { flatType: 'bachelorMale' },
                  { flatType: 'familyOrBachelorMale' }
                ]
              };
              break;

            case 'bachelorFemale':
              flatTypeCondition = {
                $or: [
                  { flatType: 'bachelorFemale' },
                  { flatType: 'familyOrBachelorFemale' }
                ]
              };
              break;

            case 'familyOrBachelorMale':
              flatTypeCondition = { flatType: 'familyOrBachelorMale' };
              break;

            case 'familyOrBachelorFemale':
              flatTypeCondition = { flatType: 'familyOrBachelorFemale' };
              break;

            default:
              flatTypeCondition = { flatType: flatType };
          }
          conditions.push(flatTypeCondition);
        }

        // Rent range filter with validation
        if (minRent || maxRent) {
          let rentCondition = {};
          if (minRent) {
            const minRentNum = parseInt(minRent);
            if (!isNaN(minRentNum) && minRentNum >= 0) {
              rentCondition.$gte = minRentNum;
            }
          }
          if (maxRent) {
            const maxRentNum = parseInt(maxRent);
            if (!isNaN(maxRentNum) && maxRentNum >= 0) {
              rentCondition.$lte = maxRentNum;
            }
          }
          if (Object.keys(rentCondition).length > 0) {
            conditions.push({ rent: rentCondition });
          }
        }

        // Bedrooms filter with validation
        if (bedrooms) {
          const bedroomsNum = parseInt(bedrooms);
          if (!isNaN(bedroomsNum)) {
            if (bedrooms === '4' || bedroomsNum >= 4) {
              conditions.push({ bedrooms: { $gte: 4 } });
            } else {
              conditions.push({ bedrooms: bedroomsNum });
            }
          }
        }

        // Combine all conditions
        if (conditions.length > 0) {
          matchQuery = { $and: conditions };
        }

        // Build sort query with validation
        let sortQuery = { submitDate: -1 }; // default sort
        if (sortBy) {
          switch (sortBy) {
            case 'rent_low':
              sortQuery = { rent: 1 };
              break;
            case 'rent_high':
              sortQuery = { rent: -1 };
              break;
            case 'size_large':
              sortQuery = { sizeSqft: -1 };
              break;
            case 'size_small':
              sortQuery = { sizeSqft: 1 };
              break;
            case 'oldest':
              sortQuery = { submitDate: 1 };
              break;
            case 'latest':
            default:
              sortQuery = { submitDate: -1 };
          }
        }

        // Validate and sanitize pagination parameters
        const pageNum = Math.max(1, parseInt(page) || 1);
        const limitNum = Math.min(50, Math.max(1, parseInt(limit) || 12)); // Cap at 50
        const skip = (pageNum - 1) * limitNum;

        console.log('Match Query:', JSON.stringify(matchQuery, null, 2));
        console.log('Sort Query:', sortQuery);

        // Execute query with pagination using apartmentsC
        const apartments = await apartmentsC
          .find(matchQuery)
          .sort(sortQuery)
          .skip(skip)
          .limit(limitNum)
          .toArray();

        const totalApartments = await apartmentsC.countDocuments(matchQuery);
        const totalPages = Math.ceil(totalApartments / limitNum);

        res.json({
          apartments,
          pagination: {
            currentPage: pageNum,
            totalPages,
            totalApartments,
            hasNext: pageNum < totalPages,
            hasPrev: pageNum > 1,
            limit: limitNum
          },
          appliedFilters: {
            search: search || null,
            city: city || null,
            area: area || null,
            flatType: flatType || null,
            minRent: minRent || null,
            maxRent: maxRent || null,
            bedrooms: bedrooms || null,
            sortBy: sortBy || 'latest',
            isAvailable: isAvailable === 'false' ? false : true
          }
        });

      } catch (error) {
        console.error('Error fetching apartments:', error);
        res.status(500).json({
          error: 'Failed to fetch apartments',
          message: error.message
        });
      }
    });

    // GET: Fetch single apartment by ID
    app.get('/apartments/:id', async (req, res) => {
      try {
        const { id } = req.params;

        if (!ObjectId.isValid(id)) {
          return res.status(400).json({ error: 'Invalid apartment ID' });
        }

        const apartment = await apartmentsC.findOne({ _id: new ObjectId(id) });

        if (!apartment) {
          return res.status(404).json({ error: 'Apartment not found' });
        }

        res.json(apartment);
      } catch (error) {
        console.error('Error fetching apartment:', error);
        res.status(500).json({
          error: 'Failed to fetch apartment',
          message: error.message
        });
      }
    });

    // POST: Add new apartment
    app.post('/apartments', async (req, res) => {
      try {
        const apartmentData = {
          ...req.body,
          submitDate: new Date(),
          createdAt: new Date(),
          updatedAt: new Date()
        };

        // Validate required fields
        const requiredFields = [
          'ownerName', 'ownerEmail', 'ownerPhone', 'apartmentNo',
          'floor', 'buildingName', 'area', 'city', 'rent',
          'bedrooms', 'bathrooms', 'sizeSqft'
        ];

        for (const field of requiredFields) {
          if (!apartmentData[field]) {
            return res.status(400).json({
              error: `Missing required field: ${field}`
            });
          }
        }

        // Validate data types
        apartmentData.rent = parseInt(apartmentData.rent);
        apartmentData.floor = parseInt(apartmentData.floor);
        apartmentData.bedrooms = parseInt(apartmentData.bedrooms);
        apartmentData.bathrooms = parseInt(apartmentData.bathrooms);
        apartmentData.balconies = parseInt(apartmentData.balconies) || 0;
        apartmentData.sizeSqft = parseInt(apartmentData.sizeSqft);

        // Set default values
        if (apartmentData.isAvailable === undefined) {
          apartmentData.isAvailable = true;
        }

        if (!apartmentData.flatType) {
          apartmentData.flatType = 'family';
        }

        if (!apartmentData.images) {
          apartmentData.images = [];
        }

        if (!apartmentData.facilities) {
          apartmentData.facilities = [];
        }

        console.log('Adding new apartment:', apartmentData);

        const result = await apartmentsC.insertOne(apartmentData);

        res.status(201).json({
          message: 'Apartment added successfully',
          insertedId: result.insertedId,
          apartment: { ...apartmentData, _id: result.insertedId }
        });
      } catch (error) {
        console.error('Error adding apartment:', error);
        res.status(500).json({
          error: 'Failed to add apartment',
          message: error.message
        });
      }
    });

    // PUT: Update apartment
    app.put('/apartments/:id', async (req, res) => {
      try {
        const { id } = req.params;

        if (!ObjectId.isValid(id)) {
          return res.status(400).json({ error: 'Invalid apartment ID' });
        }

        const updateData = {
          ...req.body,
          updatedAt: new Date()
        };

        // Remove _id from update data if present
        delete updateData._id;

        // Validate and convert numeric fields
        if (updateData.rent) updateData.rent = parseInt(updateData.rent);
        if (updateData.floor) updateData.floor = parseInt(updateData.floor);
        if (updateData.bedrooms) updateData.bedrooms = parseInt(updateData.bedrooms);
        if (updateData.bathrooms) updateData.bathrooms = parseInt(updateData.bathrooms);
        if (updateData.balconies) updateData.balconies = parseInt(updateData.balconies);
        if (updateData.sizeSqft) updateData.sizeSqft = parseInt(updateData.sizeSqft);

        console.log('Updating apartment:', id, updateData);

        const result = await apartmentsC.updateOne(
          { _id: new ObjectId(id) },
          { $set: updateData }
        );

        if (result.matchedCount === 0) {
          return res.status(404).json({ error: 'Apartment not found' });
        }

        res.json({
          message: 'Apartment updated successfully',
          modifiedCount: result.modifiedCount
        });
      } catch (error) {
        console.error('Error updating apartment:', error);
        res.status(500).json({
          error: 'Failed to update apartment',
          message: error.message
        });
      }
    });

    // DELETE: Delete apartment
    app.delete('/apartments/:id', async (req, res) => {
      try {
        const { id } = req.params;

        if (!ObjectId.isValid(id)) {
          return res.status(400).json({ error: 'Invalid apartment ID' });
        }

        console.log('Deleting apartment:', id);

        const result = await apartmentsC.deleteOne({ _id: new ObjectId(id) });

        if (result.deletedCount === 0) {
          return res.status(404).json({ error: 'Apartment not found' });
        }

        res.json({
          message: 'Apartment deleted successfully',
          deletedCount: result.deletedCount
        });
      } catch (error) {
        console.error('Error deleting apartment:', error);
        res.status(500).json({
          error: 'Failed to delete apartment',
          message: error.message
        });
      }
    });

    // PATCH: Update apartment availability
    app.patch('/apartments/:id/availability', async (req, res) => {
      try {
        const { id } = req.params;
        const { isAvailable } = req.body;

        if (!ObjectId.isValid(id)) {
          return res.status(400).json({ error: 'Invalid apartment ID' });
        }

        const result = await apartmentsC.updateOne(
          { _id: new ObjectId(id) },
          {
            $set: {
              isAvailable: Boolean(isAvailable),
              updatedAt: new Date()
            }
          }
        );

        if (result.matchedCount === 0) {
          return res.status(404).json({ error: 'Apartment not found' });
        }

        res.json({
          message: 'Apartment availability updated successfully',
          modifiedCount: result.modifiedCount
        });
      } catch (error) {
        console.error('Error updating apartment availability:', error);
        res.status(500).json({
          error: 'Failed to update apartment availability',
          message: error.message
        });
      }
    });

    // GET: Get apartments statistics
    app.get('/apartments/stats/overview', async (req, res) => {
      try {
        const totalApartments = await apartmentsC.countDocuments({});

        // Use isAvailable field correctly
        const availableApartments = await apartmentsC.countDocuments({
          isAvailable: true
        });
        const occupiedApartments = await apartmentsC.countDocuments({
          isAvailable: false
        });

        const averageRent = await apartmentsC.aggregate([
          { $group: { _id: null, avgRent: { $avg: "$rent" } } }
        ]).toArray();

        // Use city field as it exists in the schema
        const cityStats = await apartmentsC.aggregate([
          { $group: { _id: "$city", count: { $sum: 1 } } },
          { $sort: { count: -1 } },
          { $limit: 5 }
        ]).toArray();

        // Get floor distribution using floor field
        const floorStats = await apartmentsC.aggregate([
          { $group: { _id: "$floor", count: { $sum: 1 } } },
          { $sort: { _id: 1 } }
        ]).toArray();

        // Get flat type distribution
        const flatTypeStats = await apartmentsC.aggregate([
          { $group: { _id: "$flatType", count: { $sum: 1 } } }
        ]).toArray();

        // Get apartment number distribution
        const apartmentStats = await apartmentsC.aggregate([
          { $group: { _id: "$apartmentNo", count: { $sum: 1 } } },
          { $sort: { _id: 1 } },
          { $limit: 10 }
        ]).toArray();

        res.json({
          total: totalApartments,
          available: availableApartments,
          occupied: occupiedApartments,
          averageRent: Math.round(averageRent[0]?.avgRent || 0),
          topCities: cityStats,
          floorDistribution: floorStats,
          flatTypeDistribution: flatTypeStats,
          apartmentDistribution: apartmentStats
        });
      } catch (error) {
        console.error('Error fetching apartment statistics:', error);
        res.status(500).json({
          error: 'Failed to fetch apartment statistics',
          message: error.message
        });
      }
    });


    app.get('/apartmentsData', async (req, res) => {
      try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 10;
        const skip = (page - 1) * limit;

        console.log('=== APARTMENTS ENDPOINT CALLED ===');
        console.log('Query parameters:', req.query);

        // Build match query
        const matchQuery = {};

        // CRITICAL FIX: Handle includeAll parameter
        if (req.query.includeAll === 'true' || req.query.showAll === 'true') {
          // Don't add any filter - show ALL apartments
          console.log('✅ Including ALL apartments');
        } else if (req.query.isAvailable !== undefined) {
          matchQuery.isAvailable = req.query.isAvailable === 'true';
        }
        // REMOVE any default isAvailable filter here!

        console.log('📋 Match query:', JSON.stringify(matchQuery, null, 2));

        // Get total count for debugging
        const totalInDB = await apartmentsC.countDocuments({});
        console.log('📊 Total in DB:', totalInDB);

        // Execute query
        const apartments = await apartmentsC.find(matchQuery)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .toArray();

        const totalMatching = await apartmentsC.countDocuments(matchQuery);
        console.log('📋 Found apartments:', apartments.length, 'out of', totalMatching);

        // Calculate pagination
        const totalPages = Math.ceil(totalMatching / limit);

        res.json({
          success: true,
          apartments: apartments,
          pagination: {
            currentPage: page,
            totalPages: totalPages,
            totalCount: totalMatching,
            hasNextPage: page < totalPages,
            hasPrevPage: page > 1,
            limit: limit
          }
        });

      } catch (error) {
        console.error('❌ Error:', error);
        res.status(500).json({
          success: false,
          error: 'Failed to fetch apartments',
          message: error.message
        });
      }
    });



    // GET: Fetch all announcements
    app.get("/announcements", verifyFBToken, async (req, res) => {
      try {
        const result = await announcementsCollection
          .find()
          .sort({ date: -1 })
          .toArray();
        res.status(200).json(result);
      } catch (error) {
        console.error("Error fetching announcements:", error);
        res.status(500).json({ message: "Failed to fetch announcements" });
      }
    });

    // User
    //  GET API for user profile
    app.get("/api/users/:email", verifyFBToken, verifyUser, async (req, res) => {
      const email = req.params.email;
      try {
        const user = await usersCollection.findOne({ email });
        const agreement = await agreementsCollection.findOne({
          userEmail: email,
        });

        const profile = {
          name: user?.name || "User",
          email: user?.email || "N/A",
          agreementDate: agreement?.date || "None",
          floor: agreement?.floor || "None",
          block: agreement?.block || "None",
          apartmentNo: agreement?.apartmentNo || "None",
        };

        res.send(profile);
      } catch (error) {
        console.error(error);
        res.status(500).send({ message: "Error fetching user profile" });
      }
    });

    // Return all users (filter members on frontend)
    app.get("/api/users", verifyFBToken, async (req, res) => {
      try {
        const users = await db.collection("users").find().toArray();
        res.send(users);
      } catch (err) {
        res.status(500).send({ error: "Failed to fetch users" });
      }
    });

    app.patch("/api/users/demote/:email", verifyFBToken, verifyAdmin, async (req, res) => {
      const email = req.params.email;
      try {
        const result = await db
          .collection("users")
          .updateOne({ email }, { $set: { role: "user" } });
        res.send(result);
      } catch (err) {
        res.status(500).send({ error: "Failed to demote user" });
      }
    });

    // POST API to save user
    app.post("/users", async (req, res) => {
      try {
        const { email, name, photoURL } = req.body;

        // Check if user already exists
        const existingUser = await usersCollection.findOne({ email });
        if (existingUser) {
          return res.status(409).json({ message: "User already exists" });
        }

        // Create new user
        const newUser = {
          email,
          name,
          photoURL,
          role: "user",
          createdAt: new Date(),
        };

        const result = await usersCollection.insertOne(newUser);
        res
          .status(201)
          .json({ message: "User created", userId: result.insertedId });
      } catch (error) {
        console.error(" Error saving user:", error);
        res.status(500).json({ message: "Server error" });
      }
    });

    
    app.get("/coupons", async (req, res) => {
      try {
        const coupons = await couponsCollection.find({}).toArray();
        res.status(200).json(coupons);
      } catch (error) {
        console.error("Failed to fetch coupons:", error);
        res.status(500).json({ message: "Internal Server Error" });
      }
    });

    //  GET all coupons
    app.get("/coupon", async (req, res) => {
      try {
        const result = await couponsCollection
          .find({ available: true })
          .toArray();
        res.status(200).json(result);
      } catch (error) {
        console.error("Failed to fetch coupon:", error);
        res.status(500).json({ message: "Internal Server Error" });
      }
    });

    // ✅ POST new coupon
    app.post("/coupons", verifyFBToken, verifyAdmin, async (req, res) => {
      try {
        const { code, discount, description } = req.body;

        if (!code || !discount || !description) {
          return res.status(400).json({ message: "All fields are required" });
        }

        const newCoupon = {
          code,
          discount: Number(discount),
          description,
          available: true, // default availability
          createdAt: new Date(),
        };

        const result = await couponsCollection.insertOne(newCoupon);
        res.status(201).json(result);
      } catch (error) {
        console.error("Failed to add coupon:", error);
        res.status(500).json({ message: "Internal Server Error" });
      }
    });

    app.put("/coupons/:id/toggle", verifyFBToken, verifyAdmin, async (req, res) => {
      try {
        const id = req.params.id;
        const coupon = await couponsCollection.findOne({
          _id: new ObjectId(id),
        });

        if (!coupon) {
          return res.status(404).json({ message: "Coupon not found" });
        }

        const updated = await couponsCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: { available: !coupon.available } }
        );

        res.status(200).json(updated);
      } catch (error) {
        console.error("Failed to toggle availability:", error);
        res.status(500).json({ message: "Internal Server Error" });
      }
    });

    // Users: PATCH to update role (e.g. to member)
    app.patch("/users/:email", verifyFBToken, verifyAdmin, async (req, res) => {
      const email = req.params.email;
      const updatedRole = req.body.role;
      const result = await usersCollection.updateOne(
        { email },
        {
          $set: {
            role: updatedRole,
          },
        }
      );
      res.send(result);
    });

    // Backend - Fix the /agreements endpoint to match frontend data structure
    app.post("/agreementsCollection", async (req, res) => {
      console.log("🔹 Incoming Agreement Request:", req.body);

      try {
        const {
          apartmentId,
          tenantEmail,
          tenantName,
          ownerEmail,
          ownerName,
          buildingName,
          apartmentNo,
          floor,
          block,
          area,
          city,
          rent,
          sizeSqft,
          bedrooms,
          bathrooms,
          flatType,
          balconies,
          status,
          requestDate,
          createdAt
        } = req.body;

        // Validate required fields
        if (!tenantEmail || !apartmentId || !tenantName || !apartmentNo) {
          return res.status(400).json({ message: "Missing required fields" });
        }

        // Check if user already has a pending/accepted agreement for this apartment
        const existingAgreement = await agreementsCollection.findOne({
          tenantEmail: tenantEmail,
          apartmentId: apartmentId,
          status: { $in: ["pending", "accepted"] }
        });

        if (existingAgreement) {
          return res.status(409).json({
            message: "You already have an agreement for this apartment",
            existing: true
          });
        }

        // Create agreement document
        const agreementData = {
          apartmentId,
          tenantEmail,
          tenantName,
          ownerEmail,
          ownerName,
          buildingName,
          apartmentNo,
          floor,
          block: block || "",
          area,
          city,
          rent: parseInt(rent),
          sizeSqft: parseInt(sizeSqft),
          bedrooms: parseInt(bedrooms),
          bathrooms: parseInt(bathrooms),
          flatType,
          balconies: parseInt(balconies) || 0,
          status: status || "pending",
          requestDate: requestDate || new Date(),
          createdAt: createdAt || new Date(),
        };

        const result = await agreementsCollection.insertOne(agreementData);

        console.log("✅ Agreement saved:", result.insertedId);
        res.status(201).json({
          success: true,
          message: "Agreement request submitted successfully",
          agreementId: result.insertedId
        });

      } catch (err) {
        console.error("❌ Error saving agreement:", err.message);
        res.status(500).json({
          message: "Failed to save agreement",
          error: err.message
        });
      }
    });

    // Add endpoint to get user's agreements
    app.get("/agreementsCollection/user/:email", async (req, res) => {
      try {
        const { email } = req.params;

        if (!email) {
          return res.status(400).json({ message: "Email is required" });
        }

        const agreements = await agreementsCollection.find({
          tenantEmail: email
        }).toArray();

        res.status(200).json(agreements);
      } catch (err) {
        console.error("❌ Error fetching user agreements:", err.message);
        res.status(500).json({
          message: "Failed to fetch agreements",
          error: err.message
        });
      }
    });

    // Add endpoint to get all pending agreements for admin
    app.get("/agreementsCollection", async (req, res) => {
      try {
        const { status } = req.query;

        const filter = status ? { status } : {};
        const agreements = await agreementsCollection.find(filter).toArray();

        res.status(200).json(agreements);
      } catch (err) {
        console.error("❌ Error fetching agreements:", err.message);
        res.status(500).json({
          message: "Failed to fetch agreements",
          error: err.message
        });
      }
    });

    // Add endpoint to update agreement status with apartment availability update
    app.patch("/agreementsCollection/:id", async (req, res) => {
      try {
        const { id } = req.params;
        const { status } = req.body;

        if (!status) {
          return res.status(400).json({ message: "Status is required" });
        }

        // First, get the agreement to find the apartment ID
        const agreement = await agreementsCollection.findOne({ _id: new ObjectId(id) });

        if (!agreement) {
          return res.status(404).json({ message: "Agreement not found" });
        }

        // Update the agreement status
        const result = await agreementsCollection.updateOne(
          { _id: new ObjectId(id) },
          {
            $set: {
              status,
              updatedAt: new Date()
            }
          }
        );

        if (result.matchedCount === 0) {
          return res.status(404).json({ message: "Agreement not found" });
        }

        // If status is "accepted", update the apartment availability to false
        if (status === "accepted" && agreement.apartmentId) {
          try {
            const apartmentUpdateResult = await apartmentsC.updateOne(
              { _id: new ObjectId(agreement.apartmentId) },
              {
                $set: {
                  isAvailable: false,
                  updatedAt: new Date()
                }
              }
            );

            console.log(`Apartment ${agreement.apartmentId} availability updated:`, apartmentUpdateResult.modifiedCount > 0 ? 'Success' : 'No changes');
          } catch (apartmentError) {
            console.error("Error updating apartment availability:", apartmentError);
            // Don't fail the whole operation if apartment update fails
            // The agreement status was already updated successfully
          }
        }

        // If status is "rejected" or "cancelled", make apartment available again
        if ((status === "rejected" || status === "cancelled") && agreement.apartmentId) {
          try {
            const apartmentUpdateResult = await apartmentsC.updateOne(
              { _id: new ObjectId(agreement.apartmentId) },
              {
                $set: {
                  isAvailable: true,
                  updatedAt: new Date()
                }
              }
            );

            console.log(`Apartment ${agreement.apartmentId} made available again:`, apartmentUpdateResult.modifiedCount > 0 ? 'Success' : 'No changes');
          } catch (apartmentError) {
            console.error("Error updating apartment availability:", apartmentError);
          }
        }

        res.status(200).json({
          success: true,
          message: "Agreement status updated successfully",
          apartmentUpdated: status === "accepted" || status === "rejected" || status === "cancelled"
        });

      } catch (err) {
        console.error("❌ Error updating agreement:", err.message);
        res.status(500).json({
          message: "Failed to update agreement",
          error: err.message
        });
      }
    });
    // Add endpoint to update user role
    app.patch("/users/:email", async (req, res) => {
      try {
        const { email } = req.params;
        const { role } = req.body;

        if (!role) {
          return res.status(400).json({ message: "Role is required" });
        }

        const result = await usersCollection.updateOne(
          { email: email },
          {
            $set: {
              role,
              updatedAt: new Date()
            }
          }
        );

        if (result.matchedCount === 0) {
          return res.status(404).json({ message: "User not found" });
        }

        res.status(200).json({
          success: true,
          message: "User role updated successfully"
        });

      } catch (err) {
        console.error("❌ Error updating user role:", err.message);
        res.status(500).json({
          message: "Failed to update user role",
          error: err.message
        });
      }
    });
    // announcements
    app.post("/api/announcements", verifyFBToken, verifyAdmin, async (req, res) => {
      try {
        const {
          title,
          description,
          authorEmail,
          authorName,
          priority,
          targetAudience,
          status,
          createdAt,
          updatedAt,
          viewCount,
          isArchived,
          searchTenantName
        } = req.body;

        // Validation
        if (!title || !description) {
          return res.status(400).send({
            error: "Title and description are required",
            success: false
          });
        }

        // If searching for tenant names, get member emails from agreements
        let targetMembers = [];
        if (searchTenantName && searchTenantName.trim()) {
          try {
            const matchingAgreements = await agreementsCollection.find({
              tenantName: { $regex: searchTenantName.trim(), $options: 'i' },
              status: { $in: ["accepted", "pending"] }
            }).toArray();

            targetMembers = matchingAgreements.map(agreement => agreement.tenantEmail);
          } catch (searchError) {
            console.error("Error searching tenant names:", searchError);
          }
        }

        // Create announcement object with default values
        const announcement = {
          title: title.trim(),
          description: description.trim(),
          authorEmail: authorEmail || req.decoded?.email || "admin@example.com",
          authorName: authorName || req.decoded?.name || "Admin",
          priority: priority || "normal",
          targetAudience: targetAudience || "all",
          targetMembers: targetMembers.length > 0 ? targetMembers : undefined,
          status: status || "active",
          createdAt: createdAt || new Date(),
          updatedAt: updatedAt || new Date(),
          viewCount: viewCount || 0,
          isArchived: isArchived || false
        };

        // Insert into database
        const result = await announcementsCollection.insertOne(announcement);

        if (result.insertedId) {
          res.status(201).send({
            insertedId: result.insertedId,
            success: true,
            message: "Announcement created successfully",
            targetedMembers: targetMembers.length
          });
        } else {
          res.status(500).send({
            error: "Failed to create announcement",
            success: false
          });
        }
      } catch (error) {
        console.error("Announcement creation error:", error);
        res.status(500).send({
          error: "Internal server error while creating announcement",
          success: false
        });
      }
    });

    // Add this to your backend routes
    app.get("/api/members/search", verifyFBToken, verifyAdmin, async (req, res) => {
      try {
        const { name, tenantName, search } = req.query;
        const searchQuery = search || name || tenantName;

        if (!searchQuery || searchQuery.trim().length < 2) {
          return res.status(400).json({
            error: "Search query must be at least 2 characters",
            success: false,
            results: []
          });
        }

        // Search in agreements collection for tenant names
        const agreements = await agreementsCollection.find({
          $or: [
            { tenantName: { $regex: searchQuery.trim(), $options: 'i' } },
            { tenantEmail: { $regex: searchQuery.trim(), $options: 'i' } }
          ],
          status: { $in: ["accepted", "pending"] }
        }).toArray();

        // Map agreements to member format with proper structure
        const searchResults = agreements.map(agreement => ({
          _id: agreement._id,
          tenantName: agreement.tenantName,
          name: agreement.tenantName, // Ensure both fields are available
          email: agreement.tenantEmail,
          apartmentInfo: `${agreement.buildingName} - Apt ${agreement.apartmentNo}`,
          floor: agreement.floor,
          status: agreement.status
        }));

        // Remove duplicates based on email
        const uniqueResults = searchResults.filter((member, index, self) =>
          index === self.findIndex(m => m.email === member.email)
        );

        res.json({
          success: true,
          results: uniqueResults,
          count: uniqueResults.length
        });

      } catch (error) {
        console.error("Member search error:", error);
        res.status(500).json({
          error: "Internal server error during member search",
          success: false,
          results: []
        });
      }
    });
    // Agreements: PATCH to mark as checked
    app.patch("/agreementsCollection/:id", verifyFBToken, async (req, res) => {
      const id = req.params.id;
      const updatedDoc = {
        $set: {
          status: req.body.status || "checked",
        },
      };
      const result = await agreementsCollection.updateOne(
        { _id: new ObjectId(id) },
        updatedDoc
      );
      res.send(result);
    });

    // Users: PATCH to update role (e.g. to member)
    app.patch("/users/:email", verifyFBToken, verifyAdmin, async (req, res) => {
      const email = req.params.email;
      const updatedRole = req.body.role;
      const result = await usersCollection.updateOne(
        { email },
        {
          $set: {
            role: updatedRole,
          },
        }
      );
      res.send(result);
    });

    // payment
    app.get("/agreementsCollection", verifyFBToken, verifyMember, async (req, res) => {
      const email = req.query.email;
      console.log("[Backend] Received email:", email);

      const result = await agreementsCollection.findOne({ email: email });
      console.log("[Backend] Found agreement:", result);

      if (!result) {
        return res.status(404).json({ message: "No agreement found" });
      }

      res.json(result);
    });

    app.get("/admin/stats", verifyFBToken, verifyAdmin, async (req, res) => {
      try {
        // Get the admin info (assume only one admin)
        const admin = await usersCollection.findOne(
          { role: "admin" },
          { projection: { password: 0 } }
        );

        if (!admin) return res.status(404).json({ message: "Admin not found" });

        // Total rooms
        const totalRooms = await apartmentsC.countDocuments();

        // Available rooms
        const availableRooms = await apartmentsC.countDocuments({
          isAvailable: true,
        });

        // Agreement/unavailable rooms
        const agreementRooms = await apartmentsC.countDocuments({
          isAvailable: false,
        });

        // Total users
        const totalUsers = await usersCollection.countDocuments({
          role: "user",
        });

        // Total members
        const totalMembers = await usersCollection.countDocuments({
          role: "member",
        });

        res.json({
          admin: {
            name: admin.name,
            email: admin.email,
            image: admin.image || null,
          },
          stats: {
            totalRooms,
            availableRooms,
            agreementRooms,
            totalUsers,
            totalMembers,
          },
        });
      } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Server error" });
      }
    });

    // POST /api/system-settings - Save system settings
app.post('/system-settings', async (req, res) => {
  try {
    console.log('Saving system settings to database:', req.body);

    const {
      siteName,
      siteDescription,
      maintenanceMode,
      registrationEnabled,
      bannerImages,
      bannerImageUrl,
      bannerTitle,
      bannerSubtitle
    } = req.body;

    // Validate required fields
    if (!siteName || !siteDescription) {
      return res.status(400).json({
        success: false,
        error: 'Site name and description are required'
      });
    }

    // Prepare settings data
    const settingsData = {
      siteName: siteName.trim(),
      siteDescription: siteDescription.trim(),
      maintenanceMode: Boolean(maintenanceMode),
      registrationEnabled: Boolean(registrationEnabled),
      bannerImages: Array.isArray(bannerImages) ? bannerImages : [],
      bannerImageUrl: bannerImageUrl || "",
      bannerTitle: (bannerTitle || "Welcome to Our Building Management System").trim(),
      bannerSubtitle: (bannerSubtitle || "Experience premium living with world-class amenities").trim(),
      updatedAt: new Date(),
    };

    console.log('Processed settings data:', settingsData);

    // Check if settings document exists
    const existingSettings = await systemSettingsCollection.findOne({});
    
    let result;
    if (existingSettings) {
      // Update existing settings
      result = await systemSettingsCollection.updateOne(
        { _id: existingSettings._id },
        { 
          $set: settingsData
        }
      );
      console.log('Updated existing settings:', result);
    } else {
      // Create new settings document
      result = await systemSettingsCollection.insertOne({
        ...settingsData,
        createdAt: new Date()
      });
      console.log('Created new settings document:', result);
    }

    // Fetch the updated/created document to return
    const savedSettings = await systemSettingsCollection.findOne({});

    res.json({
      success: true,
      message: 'Settings saved successfully to database',
      data: savedSettings,
      operationResult: {
        modifiedCount: result.modifiedCount || 0,
        insertedCount: result.insertedCount || 0,
        upsertedCount: result.upsertedCount || 0
      }
    });
  } catch (error) {
    console.error('Failed to save system settings:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to save system settings',
      message: error.message
    });
  }
});


// GET /api/system-settings - Load system settings
app.get('/system-settings', verifyFBToken, async (req, res) => {
  try {
    console.log('Loading system settings from database...');
    
    // Get the latest settings (there should only be one document)
    let settings = await systemSettingsCollection.findOne({});
    console.log('Found settings in DB:', settings);

    if (!settings) {
      // Create default settings if none exist
      const defaultSettings = {
        siteName: "BMS - Building Management System",
        siteDescription: "Professional building management platform",
        maintenanceMode: false,
        registrationEnabled: true,
        bannerImages: [],
        bannerImageUrl: "",
        bannerTitle: "Welcome to Our Building Management System",
        bannerSubtitle: "Experience premium living with world-class amenities",
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      console.log('Creating default settings in DB...');
      const result = await systemSettingsCollection.insertOne(defaultSettings);
      settings = { ...defaultSettings, _id: result.insertedId };
      console.log('Default settings created with ID:', result.insertedId);
    }

    res.json({
      success: true,
      data: settings
    });
  } catch (error) {
    console.error('Failed to load system settings:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to load system settings',
      message: error.message
    });
  }
});



app.get('/bannerSlider', async (req, res) => {
    try {
        console.log('Getting banner images from database...');

        if (!db) {
            throw new Error('Database not connected');
        }

        const systemSettingsCollection = db.collection('systemSettings');
        const settings = await systemSettingsCollection.findOne({});

        if (settings && settings.bannerImages && settings.bannerImages.length > 0) {
            console.log('Banner images found:', settings.bannerImages);
            res.json({
                success: true,
                data: {
                    bannerImages: settings.bannerImages,
                    siteName: settings.siteName || 'BMS - Building Management System',
                    siteDescription: settings.siteDescription || 'Professional building management platform'
                }
            });
        } else {
            console.log('No banner images found in database');
            res.json({
                success: false,
                message: 'No banner images found',
                data: {
                    bannerImages: [],
                    siteName: 'BMS - Building Management System',
                    siteDescription: 'Professional building management platform'
                }
            });
        }
    } catch (error) {
        console.error('Error fetching banner images:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch banner images',
            error: error.message
        });
    }
});
    // MongoDB health check
    // await client.db("admin").command({ ping: 1 });
    // console.log(" Successfully connected to MongoDB!");
  } catch (error) {
    console.error(" MongoDB connection failed:", error.message);
  }
}

run();

app.get("/", (req, res) => {
  res.send("Server is running!");
});

app.listen(port, () => {
  console.log(` Server is running on port ${port}`);
});
