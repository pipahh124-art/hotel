CREATE TABLE IF NOT EXISTS app_users (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(120) NOT NULL,
  username VARCHAR(60) NOT NULL,
  password VARCHAR(255) NOT NULL,
  role ENUM('admin', 'manager', 'resepsionis') NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_app_users_username (username)
) ENGINE=InnoDB DEFAULT CHARACTER SET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS app_rooms (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  number VARCHAR(20) NOT NULL,
  type VARCHAR(80) NOT NULL,
  price BIGINT NOT NULL,
  capacity SMALLINT UNSIGNED NOT NULL DEFAULT 2,
  description TEXT,
  status ENUM('available', 'maintenance') NOT NULL DEFAULT 'available',
  PRIMARY KEY (id),
  UNIQUE KEY uq_app_rooms_number (number),
  CONSTRAINT chk_app_rooms_price CHECK (price >= 0),
  CONSTRAINT chk_app_rooms_capacity CHECK (capacity > 0)
) ENGINE=InnoDB DEFAULT CHARACTER SET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS app_guests (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(150) NOT NULL,
  phone VARCHAR(40),
  email VARCHAR(190),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARACTER SET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS app_bookings (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  guest_id INT UNSIGNED NOT NULL,
  room_id INT UNSIGNED NOT NULL,
  check_in DATE NOT NULL,
  check_out DATE NOT NULL,
  guests SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  total BIGINT NOT NULL,
  status ENUM('booked', 'checked_in', 'checked_out', 'cancelled') NOT NULL DEFAULT 'booked',
  created_by INT UNSIGNED,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_app_bookings_room_dates (room_id, check_in, check_out),
  KEY idx_app_bookings_guest (guest_id),
  KEY idx_app_bookings_creator (created_by),
  CONSTRAINT chk_app_bookings_dates CHECK (check_out > check_in),
  CONSTRAINT chk_app_bookings_total CHECK (total >= 0),
  CONSTRAINT fk_app_bookings_guest FOREIGN KEY (guest_id) REFERENCES app_guests (id),
  CONSTRAINT fk_app_bookings_room FOREIGN KEY (room_id) REFERENCES app_rooms (id),
  CONSTRAINT fk_app_bookings_creator FOREIGN KEY (created_by) REFERENCES app_users (id)
) ENGINE=InnoDB DEFAULT CHARACTER SET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS app_payments (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  booking_id INT UNSIGNED NOT NULL,
  amount BIGINT NOT NULL,
  method ENUM('cash', 'transfer', 'card') NOT NULL,
  reference VARCHAR(255),
  created_by INT UNSIGNED,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_app_payments_booking_created (booking_id, created_at),
  KEY idx_app_payments_creator (created_by),
  CONSTRAINT chk_app_payments_amount CHECK (amount > 0),
  CONSTRAINT fk_app_payments_booking FOREIGN KEY (booking_id) REFERENCES app_bookings (id),
  CONSTRAINT fk_app_payments_creator FOREIGN KEY (created_by) REFERENCES app_users (id)
) ENGINE=InnoDB DEFAULT CHARACTER SET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
