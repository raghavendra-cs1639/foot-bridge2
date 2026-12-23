const FOOD_CATEGORIES = [
  'Cooked Meals',
  'Fresh Produce',
  'Bakery & Bread',
  'Dairy & Beverages',
  'Packaged & Dry Goods',
  'Sweets & Desserts',
  'Other'
];

const QUANTITY_UNITS = ['plates', 'kg', 'liters', 'packets', 'boxes', 'servings'];

const DONOR_TYPES = [
  'Restaurant',
  'Hotel',
  'Hostel / PG',
  'Supermarket / Grocery',
  'Event Organizer / Catering',
  'Individual'
];

const SUPPORTED_LANGUAGES = ['en', 'kn', 'hi', 'te', 'mr'];

function cleanText(value, maxLength = 255) {
  if (value === undefined || value === null) return '';
  return String(value).replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function isValidPhone(phone) {
  const digits = String(phone || '').replace(/[\s\-()]/g, '');
  return /^\+?\d{10,15}$/.test(digits);
}

function isValidPinCode(pinCode) {
  return /^\d{6}$/.test(String(pinCode || '').trim());
}

function validatePasswordStrength(password) {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
    return 'Password must include at least one uppercase letter, one lowercase letter, and one number.';
  }
  return null;
}

function parsePositiveDecimal(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100) / 100;
}

function parsePositiveInt(value) {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

function parseMysqlDateTime(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

function toMysqlDateTimeString(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

function validateRegistrationPayload(body) {
  const role = cleanText(body.role, 20).toLowerCase();
  if (!['donor', 'ngo'].includes(role)) {
    return { error: 'Registration role must be either donor or ngo.' };
  }

  const full_name = cleanText(body.full_name, 120);
  const email = cleanText(body.email, 160).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  const confirm_password = typeof body.confirm_password === 'string' ? body.confirm_password : '';
  const phone = cleanText(body.phone, 20);
  const organization_name = cleanText(body.organization_name, 160) || null;
  const donor_type = role === 'donor' ? cleanText(body.donor_type, 60) || 'Individual' : null;
  const ngo_registration_no = role === 'ngo' ? cleanText(body.ngo_registration_no, 80) || null : null;
  const address = cleanText(body.address, 255) || null;
  const city = cleanText(body.city, 100);
  const village_town = cleanText(body.village_town, 100) || null;
  const district = cleanText(body.district, 100);
  const state = cleanText(body.state, 100);
  const pin_code = cleanText(body.pin_code, 10);
  const rawLang = cleanText(body.preferred_language, 10).toLowerCase();
  const preferred_language = SUPPORTED_LANGUAGES.includes(rawLang) ? rawLang : 'en';

  if (full_name.length < 2) return { error: 'Full name must be at least 2 characters.' };
  if (!isValidEmail(email)) return { error: 'Please enter a valid email address.' };

  const passwordErr = validatePasswordStrength(password);
  if (passwordErr) return { error: passwordErr };
  if (password !== confirm_password) {
    return { error: 'Passwords do not match. Please confirm your password.' };
  }

  if (!isValidPhone(phone)) return { error: 'Please enter a valid 10-15 digit mobile number.' };
  if (role === 'ngo' && !organization_name) {
    return { error: 'NGO / Organization name is required.' };
  }
  if (!city) return { error: 'City / Town is required.' };
  if (!district) return { error: 'District is required.' };
  if (!state) return { error: 'State is required.' };
  if (!isValidPinCode(pin_code)) return { error: 'Please enter a valid 6-digit PIN code.' };

  return {
    data: {
      role,
      full_name,
      email,
      password,
      phone,
      organization_name,
      donor_type,
      ngo_registration_no,
      address,
      city,
      village_town,
      district,
      state,
      pin_code,
      preferred_language
    }
  };
}

function validateProfileUpdatePayload(body, role) {
  const full_name = cleanText(body.full_name, 120);
  const phone = cleanText(body.phone, 20);
  const organization_name = cleanText(body.organization_name, 160) || null;
  const donor_type = role === 'donor' ? cleanText(body.donor_type, 60) || 'Individual' : null;
  const ngo_registration_no = role === 'ngo' ? cleanText(body.ngo_registration_no, 80) || null : null;
  const address = cleanText(body.address, 255) || null;
  const city = cleanText(body.city, 100);
  const village_town = cleanText(body.village_town, 100) || null;
  const district = cleanText(body.district, 100);
  const state = cleanText(body.state, 100);
  const pin_code = cleanText(body.pin_code, 10);
  const rawLang = cleanText(body.preferred_language, 10).toLowerCase();
  const preferred_language = SUPPORTED_LANGUAGES.includes(rawLang) ? rawLang : null;

  if (full_name.length < 2) return { error: 'Full name must be at least 2 characters.' };
  if (!isValidPhone(phone)) return { error: 'Please enter a valid 10-15 digit mobile number.' };
  if (role === 'ngo' && !organization_name) {
    return { error: 'NGO / Organization name is required.' };
  }
  if (!city) return { error: 'City / Town is required.' };
  if (!district) return { error: 'District is required.' };
  if (!state) return { error: 'State is required.' };
  if (!isValidPinCode(pin_code)) return { error: 'Please enter a valid 6-digit PIN code.' };

  return {
    data: {
      full_name,
      phone,
      organization_name,
      donor_type,
      ngo_registration_no,
      address,
      city,
      village_town,
      district,
      state,
      pin_code,
      preferred_language
    }
  };
}

function validateDonationPayload(body) {
  const food_name = cleanText(body.food_name, 150);
  const category = cleanText(body.category, 60);
  const description = cleanText(body.description, 1000) || null;
  const quantity_total = parsePositiveDecimal(body.quantity);
  const quantity_unit = cleanText(body.quantity_unit, 30);
  const preparedDate = parseMysqlDateTime(body.prepared_at);
  const expiresDate = parseMysqlDateTime(body.expires_at);
  const pickup_address = cleanText(body.pickup_address, 255);
  const city = cleanText(body.city, 100);
  const village_town = cleanText(body.village_town, 100) || null;
  const district = cleanText(body.district, 100);
  const state = cleanText(body.state, 100);
  const pin_code = cleanText(body.pin_code, 10);
  const contact_name = cleanText(body.contact_name, 120);
  const contact_phone = cleanText(body.contact_phone, 20);

  if (food_name.length < 2) return { error: 'Food name must be at least 2 characters.' };
  if (!FOOD_CATEGORIES.includes(category)) {
    return { error: 'Please select a valid food category.' };
  }
  if (!quantity_total) return { error: 'Quantity must be a positive number.' };
  if (!QUANTITY_UNITS.includes(quantity_unit)) {
    return { error: 'Please select a valid quantity unit.' };
  }
  if (!preparedDate) return { error: 'Please provide a valid preparation date and time.' };
  if (!expiresDate) return { error: 'Please provide a valid expiry date and time.' };
  if (expiresDate <= preparedDate) {
    return { error: 'Expiry date and time must be later than preparation date and time.' };
  }
  if (expiresDate <= new Date()) {
    return { error: 'Expiry date and time must be in the future.' };
  }
  if (pickup_address.length < 5) return { error: 'Pickup address is required (at least 5 characters).' };
  if (!city) return { error: 'City is required.' };
  if (!district) return { error: 'District is required.' };
  if (!state) return { error: 'State is required.' };
  if (!isValidPinCode(pin_code)) return { error: 'Please enter a valid 6-digit PIN code.' };
  if (contact_name.length < 2) return { error: 'Contact person name is required.' };
  if (!isValidPhone(contact_phone)) return { error: 'Please enter a valid contact phone number.' };

  return {
    data: {
      food_name,
      category,
      description,
      quantity_total,
      quantity_unit,
      prepared_at: toMysqlDateTimeString(preparedDate),
      expires_at: toMysqlDateTimeString(expiresDate),
      pickup_address,
      city,
      village_town,
      district,
      state,
      pin_code,
      contact_name,
      contact_phone
    }
  };
}

module.exports = {
  FOOD_CATEGORIES,
  QUANTITY_UNITS,
  DONOR_TYPES,
  SUPPORTED_LANGUAGES,
  cleanText,
  isValidEmail,
  isValidPhone,
  isValidPinCode,
  validatePasswordStrength,
  parsePositiveDecimal,
  parsePositiveInt,
  validateRegistrationPayload,
  validateProfileUpdatePayload,
  validateDonationPayload
};
