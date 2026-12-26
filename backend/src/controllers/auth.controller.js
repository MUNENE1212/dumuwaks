const User = require('../models/User');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const speakeasy = require('speakeasy');
const QRCode = require('qrcode');
const { sendVerificationEmail } = require('../services/email.service');
const { consentForNewUser } = require('../services/email/consent');
const { readChannels, readTitle, ContactPrefsError } = require('../services/contactPrefs');
const redis = require('../config/redis');
const { encrypt, decrypt, isEncrypted } = require('../utils/encryption');

/**
 * 2FA lives in the schema's twoFactorSecret / twoFactorEnabled. Until
 * 2026-12 this controller used a `twoFactorAuth` object the schema does not
 * define, so Mongoose dropped it and 2FA could never be turned on. The TOTP
 * secret is stored encrypted (AES-256, ENCRYPTION_KEY).
 */
const totpSecret = (user) => {
  const s = user.twoFactorSecret;
  if (!s) return null;
  return isEncrypted(s) ? decrypt(s) : s;
};
const totpOk = (user, code) => {
  const secret = totpSecret(user);
  return Boolean(secret) && speakeasy.totp.verify({ secret, encoding: 'base32', token: String(code), window: 1 });
};

/**
 * Generate JWT Token
 */
const SIGNUP_SOURCES = User.schema.path('signupSource').enumValues;

const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRE || '7d'
  });
};

/**
 * The answer to a registration for an email or phone number that already has
 * an account. One message for both, so the endpoint says no more than it must.
 */
const alreadyRegistered = () => ({
  success: false,
  code: 'ALREADY_REGISTERED',
  message: 'An account with this email or phone number already exists. Log in instead, or contact us on WhatsApp if you cannot.'
});

/**
 * @desc    Register a new user
 * @route   POST /api/v1/auth/register
 * @access  Public
 */
exports.register = async (req, res) => {
  try {
    const {
      firstName,
      lastName,
      email,
      phoneNumber,
      password,
      role,
      location,
      marketingOptIn,
      src,
      ref,
      contactChannels,
      providerTitle
    } = req.body;

    // Read before anything is written, so a bad choice changes nothing
    let channels;
    let title;
    try {
      channels = contactChannels === undefined ? undefined : readChannels(contactChannels);
      title = role === 'technician' && providerTitle !== undefined ? readTitle(providerTitle) : undefined;
    } catch (e) {
      if (e instanceof ContactPrefsError) return res.status(400).json({ success: false, code: e.code, message: e.message });
      throw e;
    }

    // Check if user already exists
    const existingUser = await User.findOne({
      $or: [{ email }, { phoneNumber }]
    });

    if (existingUser) {
      // 409 with a code the client can act on: the person almost always
      // already has an account they could not get into (see login below).
      console.warn('[register] refused: ALREADY_REGISTERED');
      return res.status(409).json(alreadyRegistered());
    }

    // Joined from a provider's invite link: remember who, if they are a provider in good standing
    let referredBy;
    if (src === 'invite' && typeof ref === 'string' && /^[a-f0-9]{24}$/.test(ref)) {
      const inviter = await User.findOne({ _id: { $eq: String(ref) }, role: 'technician', status: 'active', deletedAt: null }).select('_id').lean();
      referredBy = inviter?._id;
    }

    // Create user
    const user = await User.create({
      firstName,
      lastName,
      email,
      phoneNumber,
      password, // Will be hashed by pre-save hook
      role: role || 'customer',
      location: location ? {
        type: 'Point',
        coordinates: location.coordinates,
        address: location.address
      } : undefined,
      signupSource: SIGNUP_SOURCES.includes(src) && src !== 'staff' ? src : undefined, // anything else is dropped
      ...(referredBy ? { referredBy } : {}),
      ...consentForNewUser(marketingOptIn, 'register'),
      ...(channels ? { contactChannels: { ...channels, updatedAt: new Date(), updatedVia: 'register' } } : {}),
      ...(title ? { providerTitle: title } : {})
    });

    // Generate verification token using model helper
    const verificationToken = user.generateEmailVerificationToken();
    await user.save();

    // Send verification email (non-blocking — don't fail registration if email fails).
    // The outcome is reported, so the client can offer a resend instead of
    // telling the person to check an inbox that will stay empty.
    let verificationEmailSent = true;
    try {
      await sendVerificationEmail(user, verificationToken);
      await User.updateOne({ _id: user._id }, { $set: { emailVerificationSentAt: new Date() } });
    } catch (emailError) {
      verificationEmailSent = false;
      console.error(`Failed to send verification email: ${emailError.code || 'EUNKNOWN'}`);
    }

    // Generate token
    const token = generateToken(user._id);

    res.status(201).json({
      success: true,
      message: verificationEmailSent
        ? 'User registered successfully. Please verify your email.'
        : 'User registered successfully. We could not send the verification email; you can resend it from your dashboard.',
      verificationEmailSent,
      token,
      user: {
        _id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phoneNumber: user.phoneNumber,
        role: user.role,
        profilePicture: user.profilePicture?.url || user.profilePicture,
        status: user.status,
        isEmailVerified: user.isEmailVerified,
        twoFactorEnabled: Boolean(user.twoFactorEnabled),
        createdAt: user.createdAt,
        updatedAt: user.updatedAt
      }
    });
  } catch (error) {
    console.error('Register error:', error.message);

    // Handle Mongoose validation errors
    if (error.name === 'ValidationError') {
      const errors = Object.values(error.errors).map(err => err.message);
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors
      });
    }

    // Duplicate key: the same person racing the existence check above.
    if (error.code === 11000) {
      console.warn('[register] refused: ALREADY_REGISTERED (duplicate key)');
      return res.status(409).json(alreadyRegistered());
    }

    res.status(500).json({
      success: false,
      message: 'Error registering user',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

/**
 * @desc    Login user
 * @route   POST /api/v1/auth/login
 * @access  Public
 */
exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;

    // Validate input
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide email and password'
      });
    }

    // Find user and include password
    const user = await User.findOne({ email }).select('+password');

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Check password
    const isPasswordMatch = await bcrypt.compare(password, user.password);

    if (!isPasswordMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Check if account is active
    if (user.status !== 'active') {
      return res.status(403).json({
        success: false,
        message: `Account is ${user.status}. Please contact support.`
      });
    }

    // An unverified email does NOT block login. It used to (403 behind
    // ENABLE_EMAIL_VERIFICATION) and, with the verification mail failing,
    // every technician who signed up from October 2026 on was locked out of
    // an account they could not re-create. The response carries
    // isEmailVerified, the dashboard shows a resend banner, and any action
    // that truly needs a verified address uses the requireVerified middleware.

    // Check if 2FA is enabled
    if (user.twoFactorEnabled) {
      // Generate temp token for 2FA verification
      const tempToken = jwt.sign(
        { id: user._id, requires2FA: true },
        process.env.JWT_SECRET,
        { expiresIn: '10m' }
      );

      return res.status(200).json({
        success: true,
        requires2FA: true,
        tempToken,
        message: 'Please enter your 2FA code'
      });
    }

    // Update login history
    user.loginHistory.push({
      timestamp: new Date(),
      ipAddress: req.ip,
      device: String(req.headers['user-agent'] || '').slice(0, 200)
    });

    // Keep only last 10 login records
    if (user.loginHistory.length > 10) {
      user.loginHistory = user.loginHistory.slice(-10);
    }

    user.lastLogin = new Date();
    await user.save();

    // Generate token
    const token = generateToken(user._id);

    res.status(200).json({
      success: true,
      token,
      user: {
        _id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phoneNumber: user.phoneNumber,
        role: user.role,
        profilePicture: user.profilePicture?.url || user.profilePicture,
        status: user.status,
        isEmailVerified: user.isEmailVerified,
        twoFactorEnabled: Boolean(user.twoFactorEnabled),
        rating: user.rating,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      success: false,
      message: 'Error logging in',
    });
  }
};

/**
 * @desc    Verify 2FA code
 * @route   POST /api/v1/auth/verify-2fa
 * @access  Public (with temp token)
 */
exports.verify2FA = async (req, res) => {
  try {
    const { tempToken, code } = req.body;

    if (!tempToken || !code) {
      return res.status(400).json({
        success: false,
        message: 'Please provide temp token and 2FA code'
      });
    }

    // Verify temp token
    const decoded = jwt.verify(String(tempToken), process.env.JWT_SECRET, { algorithms: ['HS256'] });

    if (!decoded.requires2FA) {
      return res.status(400).json({
        success: false,
        message: 'Invalid temp token'
      });
    }

    // Get user
    const user = await User.findById(decoded.id);

    if (!user || !user.twoFactorEnabled) {
      return res.status(400).json({
        success: false,
        message: 'Invalid request'
      });
    }
    if (user.status !== 'active') {
      return res.status(403).json({
        success: false,
        message: `Account is ${user.status}. Please contact support.`
      });
    }

    if (!totpOk(user, code)) {
      console.warn('[auth] verify-2fa: BAD_CODE');
      return res.status(401).json({
        success: false,
        message: 'Invalid 2FA code'
      });
    }

    // Update login history
    user.loginHistory.push({
      timestamp: new Date(),
      ipAddress: req.ip,
      device: String(req.headers['user-agent'] || '').slice(0, 200)
    });

    user.lastLogin = new Date();
    await user.save();

    // Generate full access token
    const token = generateToken(user._id);

    res.status(200).json({
      success: true,
      token,
      user: {
        _id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phoneNumber: user.phoneNumber,
        role: user.role,
        profilePicture: user.profilePicture?.url || user.profilePicture,
        status: user.status,
        isEmailVerified: user.isEmailVerified,
        twoFactorEnabled: Boolean(user.twoFactorEnabled),
        rating: user.rating,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt
      }
    });
  } catch (error) {
    console.error('2FA verification error:', error);
    res.status(500).json({
      success: false,
      message: 'Error verifying 2FA code',
    });
  }
};

/**
 * @desc    Get current logged in user
 * @route   GET /api/v1/auth/me
 * @access  Private
 */
exports.getMe = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    res.status(200).json({
      success: true,
      user
    });
  } catch (error) {
    console.error('Get me error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching user data'
    });
  }
};

/**
 * @desc    Logout user — blacklist current JWT
 * @route   POST /api/v1/auth/logout
 * @access  Private
 */
exports.logout = async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];

    if (token) {
      // Decode to get expiry so blacklist entry auto-expires with the token
      const decoded = jwt.decode(token);
      const ttl = decoded?.exp ? decoded.exp - Math.floor(Date.now() / 1000) : 0;

      if (ttl > 0) {
        try {
          await redis.set(`bl:${token}`, '1');
          await redis.expire(`bl:${token}`, ttl);
        } catch (_) {
          // Redis unavailable — token won't be blacklisted but logout still succeeds
        }
      }
    }

    res.status(200).json({
      success: true,
      message: 'Logged out successfully'
    });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({
      success: false,
      message: 'Error logging out'
    });
  }
};

/** One log line per refusal or outcome: a reason code, never an address or a token. */
const logAuth = (flow, code) => console.warn(`[auth] ${flow}: ${code}`);

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

/** The same answer whether or not an account exists. */
const RESET_SENT = 'If an account exists for that email, we have sent a link to reset the password. It works for 1 hour.';
const VERIFY_SENT = 'If that email has an account that still needs confirming, we have sent a new link. It works for 24 hours.';

/**
 * @desc    Forgot password
 * @route   POST /api/v1/auth/forgot-password
 * @access  Public
 *
 * Always answers 200 with the same message, so it never says whether an
 * account exists. The token is stored hashed (sha256), lives 1 hour, and is
 * cleared when used.
 */
exports.forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;
    const user = await User.findOne({ email });

    if (!user) {
      logAuth('forgot-password', 'NO_ACCOUNT');
      return res.status(200).json({ success: true, message: RESET_SENT });
    }
    if (user.status !== 'active') {
      logAuth('forgot-password', `STATUS_${String(user.status || 'missing').toUpperCase()}`);
      return res.status(200).json({ success: true, message: RESET_SENT });
    }

    // generatePasswordResetToken sets passwordResetToken (hashed) and a 1 h expiry.
    // updateOne writes only these two fields, so an older document that would
    // fail today's validation can still reset its password.
    const resetToken = user.generatePasswordResetToken();
    await User.updateOne(
      { _id: user._id },
      { $set: { passwordResetToken: user.passwordResetToken, passwordResetExpires: user.passwordResetExpires } }
    );

    try {
      const emailService = require('../services/email.service');
      await emailService.sendPasswordResetEmail(user, resetToken);
      logAuth('forgot-password', 'SENT');
    } catch (emailError) {
      logAuth('forgot-password', `MAIL_${String(emailError.mailState || 'error').toUpperCase()}`);
    }

    res.status(200).json({
      success: true,
      message: RESET_SENT,
      // For local development only
      ...(process.env.NODE_ENV === 'development' && { resetToken })
    });
  } catch (error) {
    console.error(`Forgot password error: ${error.name || 'Error'}`);
    res.status(500).json({
      success: false,
      message: 'Error processing forgot password request'
    });
  }
};

/**
 * @desc    Reset password
 * @route   POST /api/v1/auth/reset-password/:resetToken
 * @access  Public
 *
 * Single use: the token is cleared on success. Every existing session is
 * logged out (passwordChangedAt; protect refuses older tokens), a
 * "password changed" email goes out, and the person is sent to log in. No
 * token is returned: that would skip 2FA for an account that has it.
 */
exports.resetPassword = async (req, res) => {
  try {
    const { resetToken } = req.params;
    const { password } = req.body; // validated by the route (auth.routes.js)

    const user = await User.findOne({ passwordResetToken: hashToken(resetToken) });

    if (!user || !user.passwordResetExpires || user.passwordResetExpires.getTime() <= Date.now()) {
      const code = user ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID';
      logAuth('reset-password', code);
      return res.status(400).json({
        success: false,
        code,
        message: code === 'TOKEN_EXPIRED'
          ? 'This reset link has expired. Ask for a new one.'
          : 'This reset link is not valid or has already been used. Ask for a new one.'
      });
    }

    user.password = password; // hashed by the pre-save hook
    user.passwordResetToken = undefined;
    user.passwordResetExpires = undefined;
    user.passwordChangedAt = new Date();
    user.refreshTokens = [];
    // The link reached this inbox, which proves the address is theirs.
    if (!user.isEmailVerified) {
      user.isEmailVerified = true;
      user.emailVerificationExpires = undefined;
    }
    await user.save();
    logAuth('reset-password', 'RESET');

    try {
      const emailService = require('../services/email.service');
      await emailService.sendPasswordChangedEmail(user);
    } catch (emailError) {
      logAuth('reset-password', `CHANGED_MAIL_${String(emailError.mailState || 'error').toUpperCase()}`);
    }

    res.status(200).json({
      success: true,
      code: 'PASSWORD_RESET',
      message: 'Your password has been changed. Log in with your new password.'
    });
  } catch (error) {
    console.error(`Reset password error: ${error.name || 'Error'}`);
    res.status(500).json({
      success: false,
      message: 'Error resetting password'
    });
  }
};

/**
 * @desc    Verify email
 * @route   GET /api/v1/auth/verify-email/:token
 * @access  Public
 *
 * Answers with a code the page can act on: VERIFIED, ALREADY_VERIFIED,
 * TOKEN_EXPIRED or TOKEN_INVALID. The hashed token is kept after use, so a
 * second tap on the same link says "already confirmed" instead of "invalid".
 */
exports.verifyEmail = async (req, res) => {
  try {
    const { token } = req.params;
    const user = await User.findOne({ emailVerificationToken: hashToken(token) });

    if (!user) {
      logAuth('verify-email', 'TOKEN_INVALID');
      return res.status(400).json({
        success: false,
        code: 'TOKEN_INVALID',
        message: 'This link is not valid. Log in and ask for a new one.'
      });
    }

    if (user.isEmailVerified) {
      logAuth('verify-email', 'ALREADY_VERIFIED');
      return res.status(200).json({
        success: true,
        code: 'ALREADY_VERIFIED',
        message: 'Your email is already confirmed. You can log in.'
      });
    }

    if (!user.emailVerificationExpires || user.emailVerificationExpires.getTime() <= Date.now()) {
      logAuth('verify-email', 'TOKEN_EXPIRED');
      return res.status(400).json({
        success: false,
        code: 'TOKEN_EXPIRED',
        message: 'This link has expired. Ask for a new one.'
      });
    }

    await User.updateOne(
      { _id: user._id },
      { $set: { isEmailVerified: true }, $unset: { emailVerificationExpires: '' } }
    );
    logAuth('verify-email', 'VERIFIED');

    try {
      const emailService = require('../services/email.service');
      await emailService.sendWelcomeEmail(user);
    } catch (emailError) {
      logAuth('verify-email', `WELCOME_MAIL_${String(emailError.mailState || 'error').toUpperCase()}`);
    }

    res.status(200).json({
      success: true,
      code: 'VERIFIED',
      message: 'Email confirmed.'
    });
  } catch (error) {
    console.error(`Verify email error: ${error.name || 'Error'}`);
    res.status(500).json({
      success: false,
      message: 'Error verifying email'
    });
  }
};

/**
 * Create a fresh verification link for `user`, send it and record when.
 * Returns true when the email was accepted by the mail server.
 */
const sendFreshVerification = async (user, by) => {
  const verificationToken = user.generateEmailVerificationToken();
  await User.updateOne(
    { _id: user._id },
    { $set: { emailVerificationToken: user.emailVerificationToken, emailVerificationExpires: user.emailVerificationExpires } }
  );
  await sendVerificationEmail(user, verificationToken, by);
  await User.updateOne({ _id: user._id }, { $set: { emailVerificationSentAt: new Date() } });
  return true;
};
exports.sendFreshVerification = sendFreshVerification;
// Step-up checks (mailbox admin) reuse the same TOTP check as login.
exports.totpOk = totpOk;

/**
 * @desc    Resend verification email
 * @route   POST /api/v1/auth/resend-verification-email
 * @access  Public (optional auth)
 *
 * To the public it always answers 200 with one message. A logged-in person
 * asking for their own address also gets `sent: true|false`, so the banner
 * can say when the email could not go out.
 */
exports.resendVerificationEmail = async (req, res) => {
  const ownAddress = Boolean(req.user && req.user.email && req.user.email === req.body.email);
  const answer = (sent) => res.status(200).json({
    success: true,
    message: VERIFY_SENT,
    ...(ownAddress && { sent })
  });

  try {
    const { email } = req.body;
    const user = await User.findOne({ email });

    if (!user) {
      logAuth('resend-verification', 'NO_ACCOUNT');
      return answer(false);
    }
    if (user.isEmailVerified) {
      logAuth('resend-verification', 'ALREADY_VERIFIED');
      return answer(false);
    }
    if (user.status !== 'active') {
      logAuth('resend-verification', `STATUS_${String(user.status || 'missing').toUpperCase()}`);
      return answer(false);
    }

    try {
      await sendFreshVerification(user);
      logAuth('resend-verification', 'SENT');
      return answer(true);
    } catch (emailError) {
      logAuth('resend-verification', `MAIL_${String(emailError.mailState || 'error').toUpperCase()}`);
      return answer(false);
    }
  } catch (error) {
    console.error(`Resend verification error: ${error.name || 'Error'}`);
    return answer(false);
  }
};

/**
 * @desc    Setup 2FA
 * @route   POST /api/v1/auth/setup-2fa
 * @access  Private
 */
exports.setup2FA = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    if (user.twoFactorEnabled) {
      return res.status(400).json({
        success: false,
        message: '2FA is already enabled'
      });
    }

    const secret = speakeasy.generateSecret({ name: `DumuWaks (${user.email})`, length: 20 });
    const qrCode = await QRCode.toDataURL(secret.otpauth_url);

    // Saved but not enabled until a code from the app proves the scan worked.
    await User.updateOne(
      { _id: user._id },
      { $set: { twoFactorSecret: encrypt(secret.base32), twoFactorEnabled: false } }
    );

    res.status(200).json({
      success: true,
      message: 'Scan the QR code with an authenticator app, then enter the 6-digit code.',
      secret: secret.base32,
      qrCode
    });
  } catch (error) {
    console.error(`Setup 2FA error: ${error.name || 'Error'}`);
    res.status(500).json({
      success: false,
      message: 'Error setting up 2FA'
    });
  }
};

/**
 * @desc    Enable 2FA
 * @route   POST /api/v1/auth/enable-2fa
 * @access  Private
 */
exports.enable2FA = async (req, res) => {
  try {
    const { code } = req.body;
    const user = await User.findById(req.user.id);

    if (!user.twoFactorSecret) {
      return res.status(400).json({
        success: false,
        message: 'Please setup 2FA first'
      });
    }

    if (!totpOk(user, code)) {
      console.warn('[auth] enable-2fa: BAD_CODE');
      return res.status(400).json({
        success: false,
        message: 'That code did not match. Check the time on your phone and try the newest code.'
      });
    }

    await User.updateOne({ _id: user._id }, { $set: { twoFactorEnabled: true } });
    console.warn('[auth] enable-2fa: ENABLED');

    res.status(200).json({
      success: true,
      message: '2FA enabled successfully'
    });
  } catch (error) {
    console.error(`Enable 2FA error: ${error.name || 'Error'}`);
    res.status(500).json({
      success: false,
      message: 'Error enabling 2FA'
    });
  }
};

/**
 * @desc    Disable 2FA
 * @route   POST /api/v1/auth/disable-2fa
 * @access  Private
 *
 * An admin cannot turn 2FA off: the admin role requires it.
 */
exports.disable2FA = async (req, res) => {
  try {
    const { code, password } = req.body;
    const user = await User.findById(req.user.id).select('+password');

    if (!user.twoFactorEnabled) {
      return res.status(400).json({
        success: false,
        message: '2FA is not enabled'
      });
    }
    if (user.role === 'admin') {
      return res.status(403).json({
        success: false,
        code: 'TWO_FACTOR_REQUIRED',
        message: 'Admin accounts must keep 2FA on.'
      });
    }

    const isPasswordMatch = await bcrypt.compare(password, user.password);
    if (!isPasswordMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid password'
      });
    }

    if (!totpOk(user, code)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid 2FA code'
      });
    }

    await User.updateOne({ _id: user._id }, { $set: { twoFactorEnabled: false }, $unset: { twoFactorSecret: '' } });

    res.status(200).json({
      success: true,
      message: '2FA disabled successfully'
    });
  } catch (error) {
    console.error(`Disable 2FA error: ${error.name || 'Error'}`);
    res.status(500).json({
      success: false,
      message: 'Error disabling 2FA'
    });
  }
};
