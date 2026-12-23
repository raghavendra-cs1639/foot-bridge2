-- FoodBridge Enhancement Migration (001)
-- Safe, non-destructive migration preserving all existing users, donations, and requests.

USE foodbridge_db;

-- 1. Extend users table for email verification, demo account flagging, language preference, and password change tracking
ALTER TABLE users
  ADD COLUMN email_verified TINYINT(1) NOT NULL DEFAULT 0 AFTER is_active,
  ADD COLUMN is_demo TINYINT(1) NOT NULL DEFAULT 0 AFTER email_verified,
  ADD COLUMN preferred_language ENUM('en', 'kn', 'hi', 'te', 'mr') NOT NULL DEFAULT 'en' AFTER is_demo,
  ADD COLUMN password_changed_at DATETIME NULL AFTER preferred_language;

-- Preserve existing accounts as verified; explicitly mark existing demo accounts
UPDATE users SET email_verified = 1 WHERE email_verified = 0;
UPDATE users SET is_demo = 1 WHERE email IN ('demo.donor@foodbridge.org', 'demo.ngo@foodbridge.org');

-- 2. Standardize donations status (remove ambiguous 'Picked Up')
UPDATE donations SET status = 'Ready for Pickup' WHERE status = 'Picked Up';
ALTER TABLE donations
  MODIFY COLUMN status ENUM(
    'Available',
    'Requested',
    'Accepted',
    'Ready for Pickup',
    'Completed',
    'Expired',
    'Cancelled'
  ) NOT NULL DEFAULT 'Available';

-- 3. Standardize donation_requests statuses & separate message / response / pickup instructions / latest update
ALTER TABLE donation_requests
  MODIFY COLUMN status VARCHAR(32) NOT NULL DEFAULT 'REQUESTED',
  MODIFY COLUMN donor_response_note TEXT NULL,
  ADD COLUMN beneficiaries_count INT NULL AFTER requested_quantity,
  ADD COLUMN pickup_plan VARCHAR(255) NULL AFTER beneficiaries_count,
  ADD COLUMN ngo_contact_name VARCHAR(120) NULL AFTER pickup_plan,
  ADD COLUMN ngo_contact_phone VARCHAR(20) NULL AFTER ngo_contact_name,
  ADD COLUMN pickup_instructions TEXT NULL AFTER donor_response_note,
  ADD COLUMN latest_update VARCHAR(255) NULL AFTER pickup_instructions,
  ADD COLUMN latest_update_at DATETIME NULL AFTER latest_update;

UPDATE donation_requests
SET status = CASE status
  WHEN 'Requested' THEN 'REQUESTED'
  WHEN 'Accepted' THEN 'ACCEPTED'
  WHEN 'Rejected' THEN 'REJECTED'
  WHEN 'Ready for Pickup' THEN 'READY_FOR_PICKUP'
  WHEN 'Picked Up' THEN 'READY_FOR_PICKUP'
  WHEN 'Completed' THEN 'COMPLETED'
  WHEN 'Cancelled' THEN 'CANCELLED'
  ELSE UPPER(REPLACE(status, ' ', '_'))
END;

ALTER TABLE donation_requests
  MODIFY COLUMN status ENUM(
    'REQUESTED',
    'ACCEPTED',
    'REJECTED',
    'READY_FOR_PICKUP',
    'COMPLETED',
    'CANCELLED'
  ) NOT NULL DEFAULT 'REQUESTED';

UPDATE donation_requests
SET latest_update = CASE status
  WHEN 'REQUESTED' THEN 'Food request submitted by NGO.'
  WHEN 'ACCEPTED' THEN 'Your food request has been accepted.'
  WHEN 'REJECTED' THEN 'Request was rejected by the donor.'
  WHEN 'READY_FOR_PICKUP' THEN 'Food is ready for pickup.'
  WHEN 'COMPLETED' THEN 'Food received and pickup completed.'
  WHEN 'CANCELLED' THEN 'Request was cancelled.'
  ELSE 'Status updated.'
END,
latest_update_at = COALESCE(latest_update_at, updated_at, created_at)
WHERE latest_update IS NULL;

-- 4. Extend pickup_details for pickup instructions and issue notes
ALTER TABLE pickup_details
  ADD COLUMN pickup_instructions TEXT NULL AFTER notes,
  ADD COLUMN pickup_issue_note TEXT NULL AFTER pickup_instructions;

-- 5. Email OTPs table (for registration verification & forgot password)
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

-- 6. Single-use Password Reset Tokens table (issued after OTP verification)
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

-- 7. Persistent In-App Notifications table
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

-- 8. Request Messages table (NGO <-> Donor conversation per request)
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

-- 9. Request Status History table (audit trail of workflow transitions)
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
