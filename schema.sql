-- FoodBridge - Smart Food Waste Redistribution Platform
-- MySQL Database Schema (foodbridge_db)

CREATE DATABASE IF NOT EXISTS foodbridge_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE foodbridge_db;

-- 1. Users table (Donors, NGOs, Admins)
CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('donor', 'ngo', 'admin') NOT NULL,
  phone VARCHAR(20) NOT NULL,
  organization_name VARCHAR(160) NULL,
  donor_type VARCHAR(60) NULL,
  ngo_registration_no VARCHAR(80) NULL,
  address VARCHAR(255) NULL,
  city VARCHAR(100) NOT NULL,
  village_town VARCHAR(100) NULL,
  district VARCHAR(100) NOT NULL,
  state VARCHAR(100) NOT NULL,
  pin_code VARCHAR(10) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  email_verified TINYINT(1) NOT NULL DEFAULT 0,
  is_demo TINYINT(1) NOT NULL DEFAULT 0,
  preferred_language ENUM('en', 'kn', 'hi', 'te', 'mr') NOT NULL DEFAULT 'en',
  password_changed_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_users_email (email),
  INDEX idx_users_role (role),
  INDEX idx_users_active (is_active),
  INDEX idx_users_location (city, district, state, pin_code)
) ENGINE=InnoDB;

-- 2. Donations table
CREATE TABLE IF NOT EXISTS donations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  donor_id INT NOT NULL,
  food_name VARCHAR(150) NOT NULL,
  category ENUM(
    'Cooked Meals',
    'Fresh Produce',
    'Bakery & Bread',
    'Dairy & Beverages',
    'Packaged & Dry Goods',
    'Sweets & Desserts',
    'Other'
  ) NOT NULL,
  description TEXT NULL,
  quantity_total DECIMAL(10, 2) NOT NULL,
  quantity_available DECIMAL(10, 2) NOT NULL,
  quantity_unit ENUM('plates', 'kg', 'liters', 'packets', 'boxes', 'servings') NOT NULL,
  prepared_at DATETIME NOT NULL,
  expires_at DATETIME NOT NULL,
  pickup_address VARCHAR(255) NOT NULL,
  city VARCHAR(100) NOT NULL,
  village_town VARCHAR(100) NULL,
  district VARCHAR(100) NOT NULL,
  state VARCHAR(100) NOT NULL,
  pin_code VARCHAR(10) NOT NULL,
  contact_name VARCHAR(120) NOT NULL,
  contact_phone VARCHAR(20) NOT NULL,
  image_path VARCHAR(255) NULL,
  status ENUM(
    'Available',
    'Requested',
    'Accepted',
    'Ready for Pickup',
    'Completed',
    'Expired',
    'Cancelled'
  ) NOT NULL DEFAULT 'Available',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_donations_donor FOREIGN KEY (donor_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT chk_donations_qty_total CHECK (quantity_total > 0),
  CONSTRAINT chk_donations_qty_avail CHECK (quantity_available >= 0 AND quantity_available <= quantity_total),
  INDEX idx_donations_donor (donor_id),
  INDEX idx_donations_status (status),
  INDEX idx_donations_category (category),
  INDEX idx_donations_expires (expires_at),
  INDEX idx_donations_city (city),
  INDEX idx_donations_village (village_town),
  INDEX idx_donations_district (district),
  INDEX idx_donations_state (state),
  INDEX idx_donations_pin (pin_code)
) ENGINE=InnoDB;

-- 3. Donation Requests table (NGOs requesting donations)
CREATE TABLE IF NOT EXISTS donation_requests (
  id INT AUTO_INCREMENT PRIMARY KEY,
  donation_id INT NOT NULL,
  ngo_id INT NOT NULL,
  requested_quantity DECIMAL(10, 2) NOT NULL,
  beneficiaries_count INT NULL,
  pickup_plan VARCHAR(255) NULL,
  ngo_contact_name VARCHAR(120) NULL,
  ngo_contact_phone VARCHAR(20) NULL,
  message TEXT NULL,
  donor_response_note TEXT NULL,
  pickup_instructions TEXT NULL,
  latest_update VARCHAR(255) NULL,
  latest_update_at DATETIME NULL,
  status ENUM(
    'REQUESTED',
    'ACCEPTED',
    'REJECTED',
    'READY_FOR_PICKUP',
    'COMPLETED',
    'CANCELLED'
  ) NOT NULL DEFAULT 'REQUESTED',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_requests_donation FOREIGN KEY (donation_id) REFERENCES donations(id) ON DELETE CASCADE,
  CONSTRAINT fk_requests_ngo FOREIGN KEY (ngo_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT chk_requests_qty CHECK (requested_quantity > 0),
  UNIQUE KEY uq_donation_ngo (donation_id, ngo_id),
  INDEX idx_requests_ngo (ngo_id),
  INDEX idx_requests_status (status),
  INDEX idx_requests_donation (donation_id)
) ENGINE=InnoDB;

-- 4. Pickup Details table (tracks pickup milestones per accepted request)
CREATE TABLE IF NOT EXISTS pickup_details (
  id INT AUTO_INCREMENT PRIMARY KEY,
  request_id INT NOT NULL,
  pickup_person_name VARCHAR(120) NULL,
  pickup_person_phone VARCHAR(20) NULL,
  scheduled_pickup_time DATETIME NULL,
  ready_at DATETIME NULL,
  picked_up_at DATETIME NULL,
  completed_at DATETIME NULL,
  notes VARCHAR(255) NULL,
  pickup_instructions TEXT NULL,
  pickup_issue_note TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pickup_request (request_id),
  CONSTRAINT fk_pickup_request FOREIGN KEY (request_id) REFERENCES donation_requests(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 5. Admin Activity Logs table
CREATE TABLE IF NOT EXISTS admin_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  admin_id INT NULL,
  action VARCHAR(100) NOT NULL,
  target_type VARCHAR(50) NOT NULL,
  target_id INT NULL,
  details TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_admin_logs_user FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_admin_logs_created (created_at)
) ENGINE=InnoDB;

-- 6. Contact Us messages table
CREATE TABLE IF NOT EXISTS contact_messages (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL,
  subject VARCHAR(180) NOT NULL,
  message TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- 7. Express Session Store table (persists login sessions across server restarts)
CREATE TABLE IF NOT EXISTS user_sessions (
  session_id VARCHAR(128) NOT NULL PRIMARY KEY,
  expires BIGINT UNSIGNED NOT NULL,
  data MEDIUMTEXT NULL,
  INDEX idx_sessions_expires (expires)
) ENGINE=InnoDB;

-- 8. Email OTPs table
CREATE TABLE IF NOT EXISTS email_otps (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NULL,
  email VARCHAR(160) NOT NULL,
  purpose ENUM('register', 'password_reset') NOT NULL,
  otp_hash VARCHAR(255) NOT NULL,
  expires_at DATETIME NOT NULL,
  resend_available_at DATETIME NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 5,
  used_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_email_otps_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_email_otps_lookup (email, purpose, used_at),
  INDEX idx_email_otps_expires (expires_at)
) ENGINE=InnoDB;

-- 9. Single-use Password Reset Tokens table
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  token_hash VARCHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_reset_tokens_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE KEY uq_reset_token_hash (token_hash),
  INDEX idx_reset_tokens_user (user_id, used_at)
) ENGINE=InnoDB;

-- 10. Persistent In-App Notifications table
CREATE TABLE IF NOT EXISTS notifications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  type VARCHAR(50) NOT NULL,
  title VARCHAR(160) NOT NULL,
  message TEXT NOT NULL,
  donation_id INT NULL,
  request_id INT NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  read_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_notifications_donation FOREIGN KEY (donation_id) REFERENCES donations(id) ON DELETE CASCADE,
  CONSTRAINT fk_notifications_request FOREIGN KEY (request_id) REFERENCES donation_requests(id) ON DELETE CASCADE,
  INDEX idx_notifications_user_read (user_id, is_read, created_at)
) ENGINE=InnoDB;

-- 11. Request Messages table
CREATE TABLE IF NOT EXISTS request_messages (
  id INT AUTO_INCREMENT PRIMARY KEY,
  request_id INT NOT NULL,
  sender_id INT NOT NULL,
  sender_role ENUM('donor', 'ngo') NOT NULL,
  message TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_req_msg_request FOREIGN KEY (request_id) REFERENCES donation_requests(id) ON DELETE CASCADE,
  CONSTRAINT fk_req_msg_sender FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_request_messages_req (request_id, created_at)
) ENGINE=InnoDB;

-- 12. Request Status History table
CREATE TABLE IF NOT EXISTS request_status_history (
  id INT AUTO_INCREMENT PRIMARY KEY,
  request_id INT NOT NULL,
  from_status VARCHAR(32) NULL,
  to_status VARCHAR(32) NOT NULL,
  changed_by_user_id INT NULL,
  changed_by_role VARCHAR(20) NULL,
  note VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_status_hist_request FOREIGN KEY (request_id) REFERENCES donation_requests(id) ON DELETE CASCADE,
  CONSTRAINT fk_status_hist_user FOREIGN KEY (changed_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_status_history_req (request_id, created_at)
) ENGINE=InnoDB;
