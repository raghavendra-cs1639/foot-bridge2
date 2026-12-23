-- ============================================================================
-- FoodBridge - OPTIONAL DEMO DATA SEED FILE
-- ============================================================================
-- WARNING: This file contains sample/demo records ONLY for local classroom
-- demonstration or manual testing. It is NOT loaded automatically by the app.
-- All sample accounts below use the bcrypt hash for password: "DemoUser@123"
-- ============================================================================

USE foodbridge_db;

INSERT INTO users (
  full_name, email, password_hash, role, phone, organization_name,
  donor_type, ngo_registration_no, address, city, village_town, district, state, pin_code, is_active
) VALUES
(
  'Ramesh Patil',
  'demo.donor@foodbridge.org',
  '$2b$12$8uR6B6K0x2W7lF3o1V1x8O9G9vZ3G4F1sQ9V2vT9z1x5h8wY6m0Ke',
  'donor',
  '9876543210',
  'Annapurna Heritage Kitchen',
  'Restaurant',
  NULL,
  'Station Road, Near Bus Stand',
  'Nalatwad',
  'Nalatwad',
  'Vijayapura',
  'Karnataka',
  '586124',
  1
),
(
  'Meera Kulkarni',
  'demo.ngo@foodbridge.org',
  '$2b$12$8uR6B6K0x2W7lF3o1V1x8O9G9vZ3G4F1sQ9V2vT9z1x5h8wY6m0Ke',
  'ngo',
  '9845012345',
  'Vijayapura Annadaan Trust',
  NULL,
  'KA-VJP-2024-019',
  'MG Road, Sector 4',
  'Vijayapura',
  NULL,
  'Vijayapura',
  'Karnataka',
  '586101',
  1
);

INSERT INTO donations (
  donor_id, food_name, category, description, quantity_total, quantity_available,
  quantity_unit, prepared_at, expires_at, pickup_address, city, village_town,
  district, state, pin_code, contact_name, contact_phone, status
)
SELECT
  id,
  'Jowar Roti & Dal Tadka Meal Boxes',
  'Cooked Meals',
  'Freshly prepared vegetarian meal boxes packed hygienically.',
  40.00,
  40.00,
  'plates',
  NOW(),
  DATE_ADD(NOW(), INTERVAL 6 HOUR),
  'Station Road, Near Bus Stand, Nalatwad',
  'Nalatwad',
  'Nalatwad',
  'Vijayapura',
  'Karnataka',
  '586124',
  'Ramesh Patil',
  '9876543210',
  'Available'
FROM users
WHERE email = 'demo.donor@foodbridge.org'
LIMIT 1;
