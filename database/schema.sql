-- KHHREST Database Schema
-- Version: 1.0.0
-- Date: 2026-01-05
-- Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
-- Enums (Create if not exists pattern)
DO $$ BEGIN CREATE TYPE user_role AS ENUM (
  'admin',
  'manager',
  'hotelManager',
  'restaurantManager',
  'operationsManager',
  'finance',
  'staff',
  'kitchen',
  'frontDesk',
  'restaurantFrontDesk',
  'waiterWaitress',
  'housekeeping'
);
  EXCEPTION
  WHEN duplicate_object THEN null;
  END $$;

DO $$ BEGIN
  ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'operationsManager';
  ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'hotelManager';
  ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'restaurantManager';
  ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'finance';
  ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'frontDesk';
  ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'restaurantFrontDesk';
  ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'waiterWaitress';
  ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'housekeeping';
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;
DO $$ BEGIN CREATE TYPE order_status AS ENUM (
    'pending',
    'preparing',
    'ready',
    'served',
    'completed',
    'cancelled'
);
EXCEPTION
WHEN duplicate_object THEN null;
END $$;
DO $$ BEGIN CREATE TYPE order_type AS ENUM ('dine-in', 'takeout', 'delivery');
EXCEPTION
WHEN duplicate_object THEN null;
END $$;
DO $$ BEGIN CREATE TYPE payment_method_enum AS ENUM ('cash', 'card', 'mobile', 'mobile_money', 'bank_transfer', 'room_charge', 'complimentary', 'other', 'guest-folio', 'paid-at-order');
EXCEPTION
WHEN duplicate_object THEN null;
END $$;
DO $$ BEGIN CREATE TYPE payment_status AS ENUM (
    'unpaid',
    'paid',
    'refunded',
    'partially_refunded'
);
EXCEPTION
WHEN duplicate_object THEN null;
END $$;
DO $$ BEGIN CREATE TYPE refund_status AS ENUM ('pending', 'approved', 'rejected', 'completed');
EXCEPTION
WHEN duplicate_object THEN null;
END $$;
-- 1. Users & Auth
  CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  email VARCHAR(255) UNIQUE NOT NULL,
  name VARCHAR(255) NOT NULL,
  role user_role DEFAULT 'staff',
  password_hash VARCHAR(255),
  email_verified BOOLEAN DEFAULT FALSE NOT NULL,
  is_active BOOLEAN DEFAULT TRUE,
  last_login TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS deleted_staff_accounts (
  email VARCHAR(255) PRIMARY KEY,
  deleted_user_id UUID,
  deleted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_by UUID
  );

-- 2. Product Management
CREATE TABLE IF NOT EXISTS categories (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(100) UNIQUE NOT NULL,
    slug VARCHAR(100) UNIQUE NOT NULL,
    description TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS menu_items (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    description TEXT,
    price DECIMAL(10, 2) NOT NULL CHECK (price >= 0),
    category_id UUID REFERENCES categories(id) ON DELETE
    SET NULL,
        image_url TEXT,
        barcode VARCHAR(100) UNIQUE,
        is_available BOOLEAN DEFAULT TRUE,
        availability_mode TEXT NOT NULL DEFAULT 'manual' CHECK (availability_mode IN ('manual', 'automatic')),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS inventory (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    menu_item_id UUID REFERENCES menu_items(id) ON DELETE CASCADE,
    name VARCHAR(255),
    sku VARCHAR(100),
    category VARCHAR(100),
    quantity DECIMAL(10, 2) NOT NULL DEFAULT 0,
    unit VARCHAR(20) DEFAULT 'units',
    reorder_level DECIMAL(10, 2) DEFAULT 10,
    cost_price DECIMAL(10, 2),
    supplier VARCHAR(255),
    is_active BOOLEAN NOT NULL DEFAULT true,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    last_updated TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS recipe_ingredients (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    menu_item_id UUID NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
    inventory_item_id UUID NOT NULL REFERENCES inventory(id) ON DELETE RESTRICT,
    quantity DECIMAL(10, 4) NOT NULL,
    unit VARCHAR(20) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(menu_item_id, inventory_item_id)
);
CREATE INDEX IF NOT EXISTS idx_recipe_ingredients_menu_item ON recipe_ingredients(menu_item_id);

-- Fractional packaging deductions (e.g. 1 can of a 24-can carton = 0.0417) need 4 decimal
-- places; DECIMAL(10,2) truncated them and caused stock drift. Idempotent widening.
ALTER TABLE inventory ALTER COLUMN quantity TYPE NUMERIC(14, 4);
ALTER TABLE inventory ALTER COLUMN reorder_level TYPE NUMERIC(14, 4);

-- Immutable inventory top-up ledger. Inventory balance updates and ledger inserts
-- are performed together by the authenticated top-up transaction.
CREATE TABLE IF NOT EXISTS inventory_top_up_audit (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    inventory_item_id UUID NOT NULL REFERENCES inventory(id) ON DELETE RESTRICT,
    quantity_before DECIMAL(14, 3) NOT NULL CHECK (quantity_before >= 0),
    quantity_added DECIMAL(14, 3) NOT NULL CHECK (quantity_added > 0),
    quantity_after DECIMAL(14, 3) NOT NULL CHECK (quantity_after = quantity_before + quantity_added),
    performed_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    performed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    idempotency_key VARCHAR(120) NOT NULL UNIQUE,
    source VARCHAR(50) NOT NULL DEFAULT 'manual_top_up',
    request_metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_inventory_top_up_audit_item_time
    ON inventory_top_up_audit(inventory_item_id, performed_at DESC);

CREATE OR REPLACE FUNCTION prevent_inventory_top_up_audit_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'inventory_top_up_audit is append-only';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF NEW.id IS DISTINCT FROM OLD.id
           OR NEW.inventory_item_id IS DISTINCT FROM OLD.inventory_item_id
           OR NEW.quantity_before IS DISTINCT FROM OLD.quantity_before
           OR NEW.quantity_added IS DISTINCT FROM OLD.quantity_added
           OR NEW.quantity_after IS DISTINCT FROM OLD.quantity_after
           OR NEW.performed_by IS DISTINCT FROM OLD.performed_by
           OR NEW.performed_at IS DISTINCT FROM OLD.performed_at
           OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
           OR NEW.source IS DISTINCT FROM OLD.source
           OR NEW.request_metadata IS DISTINCT FROM OLD.request_metadata
        THEN
            RAISE EXCEPTION 'inventory_top_up_audit financial/quantity fields are immutable';
        END IF;
        RETURN NEW;
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS inventory_top_up_audit_immutable ON inventory_top_up_audit;
CREATE TRIGGER inventory_top_up_audit_immutable
    BEFORE UPDATE OR DELETE ON inventory_top_up_audit
    FOR EACH ROW EXECUTE FUNCTION prevent_inventory_top_up_audit_mutation();

-- 3. Order Management
CREATE TABLE IF NOT EXISTS orders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    order_number VARCHAR(50) UNIQUE NOT NULL,
    user_id UUID REFERENCES users(id) ON DELETE
    SET NULL,
        customer_name VARCHAR(255),
        table_number VARCHAR(20),
        type order_type DEFAULT 'dine-in',
        status order_status DEFAULT 'pending',
        total_amount DECIMAL(10, 2) NOT NULL DEFAULT 0,
        tax_amount DECIMAL(10, 2) DEFAULT 0,
        payment_status payment_status DEFAULT 'unpaid',
        notes TEXT,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS order_items (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    order_id UUID REFERENCES orders(id) ON DELETE CASCADE,
    menu_item_id UUID REFERENCES menu_items(id) ON DELETE
    SET NULL,
        item_name VARCHAR(255) NOT NULL,
        -- Snapshot
        quantity INT NOT NULL CHECK (quantity > 0),
        unit_price DECIMAL(10, 2) NOT NULL,
        -- Snapshot
        subtotal DECIMAL(10, 2) NOT NULL,
        notes TEXT,
        status order_status DEFAULT 'pending',
        -- Per-item status for kitchen
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
-- 4. Transactions & Finance
CREATE TABLE IF NOT EXISTS transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    order_id UUID REFERENCES orders(id) ON DELETE
    SET NULL,
        transaction_reference VARCHAR(255),
        -- External ID
        amount DECIMAL(10, 2) NOT NULL,
        currency VARCHAR(10) DEFAULT 'GHS',
        method payment_method_enum NOT NULL,
        status VARCHAR(50) NOT NULL,
  metadata JSONB,
  performed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS refund_requests (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    order_id UUID REFERENCES orders(id) ON DELETE CASCADE,
    transaction_id UUID REFERENCES transactions(id) ON DELETE
    SET NULL,
        amount DECIMAL(10, 2) NOT NULL,
        reason TEXT NOT NULL,
        status refund_status DEFAULT 'pending',
        requested_by UUID REFERENCES users(id) ON DELETE
    SET NULL,
        approved_by UUID REFERENCES users(id) ON DELETE
    SET NULL,
        approved_at TIMESTAMP WITH TIME ZONE,
        rejection_reason TEXT,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
-- 5. System Config
CREATE TABLE IF NOT EXISTS system_settings (
    key VARCHAR(100) PRIMARY KEY,
    value JSONB NOT NULL,
    description TEXT,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
-- Performance Indexes
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_menu_items_category ON menu_items(category_id);
CREATE INDEX IF NOT EXISTS idx_menu_items_barcode ON menu_items(barcode);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_transactions_order ON transactions(order_id);
CREATE INDEX IF NOT EXISTS idx_transactions_created_at ON transactions(created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_transaction_reference ON transactions(transaction_reference) WHERE transaction_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_refunds_order ON refund_requests(order_id);
CREATE INDEX IF NOT EXISTS idx_refunds_status ON refund_requests(status);
-- 6. Email Verification
CREATE TABLE IF NOT EXISTS email_verification_tokens (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email VARCHAR(255) NOT NULL,
    token_hash TEXT NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    used_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_email_verification_email ON email_verification_tokens(email);
CREATE INDEX IF NOT EXISTS idx_email_verification_expires ON email_verification_tokens(expires_at);
-- 7. Signup Attempts (Rate Limiting)
CREATE TABLE IF NOT EXISTS signup_attempts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email VARCHAR(255),
    ip VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_signup_attempts_ip ON signup_attempts(ip);
CREATE INDEX IF NOT EXISTS idx_signup_attempts_email ON signup_attempts(email);
CREATE INDEX IF NOT EXISTS idx_signup_attempts_created_at ON signup_attempts(created_at);
-- 8. Audit Logs
CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES users(id) ON DELETE
    SET NULL,
        action VARCHAR(255) NOT NULL,
        entity_type VARCHAR(100) NOT NULL,
        entity_id VARCHAR(255),
        details JSONB,
        ip_address VARCHAR(45),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id ON audit_logs(user_id);
-- 9. System Synchronization Events
CREATE TABLE IF NOT EXISTS system_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_type VARCHAR(100) NOT NULL,
    payload JSONB,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_system_events_created_at ON system_events(created_at);
-- Helper function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column() RETURNS TRIGGER AS $$ BEGIN NEW.updated_at = NOW();
RETURN NEW;
END;
$$ language 'plpgsql';
-- Apply trigger to tables
DO $$ BEGIN CREATE TRIGGER update_users_updated_at BEFORE
UPDATE ON users FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
EXCEPTION
WHEN duplicate_object THEN null;
END $$;
DO $$ BEGIN CREATE TRIGGER update_categories_updated_at BEFORE
UPDATE ON categories FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
EXCEPTION
WHEN duplicate_object THEN null;
END $$;
DO $$ BEGIN CREATE TRIGGER update_menu_items_updated_at BEFORE
UPDATE ON menu_items FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
EXCEPTION
WHEN duplicate_object THEN null;
END $$;
DO $$ BEGIN CREATE TRIGGER update_orders_updated_at BEFORE
UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
EXCEPTION
WHEN duplicate_object THEN null;
END $$;
CREATE TABLE IF NOT EXISTS transaction_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    transaction_id VARCHAR(255) NOT NULL,
    amount DECIMAL(10, 2) NOT NULL,
    currency VARCHAR(10) DEFAULT 'GHS',
    status VARCHAR(50) NOT NULL,
    payment_method VARCHAR(50),
    customer_id VARCHAR(255),
    items JSONB,
    metadata JSONB,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uniq_transaction_id UNIQUE (transaction_id)
);
CREATE INDEX IF NOT EXISTS idx_transaction_logs_created_at ON transaction_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_transaction_logs_status ON transaction_logs(status);
CREATE TABLE IF NOT EXISTS hotel_activity_ledger (
    id BIGSERIAL PRIMARY KEY,
    source TEXT NOT NULL DEFAULT 'hotel',
    event_type TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    reservation_id TEXT,
    guest_id TEXT,
    room_id TEXT,
    amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'GHS',
    description TEXT NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hotel_activity_occurred_at ON hotel_activity_ledger(occurred_at);
CREATE INDEX IF NOT EXISTS idx_hotel_activity_event_type ON hotel_activity_ledger(event_type);
CREATE TABLE IF NOT EXISTS favicons (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    urls JSONB NOT NULL,
    data BYTEA,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_favicons_created_at ON favicons(created_at);
CREATE TABLE IF NOT EXISTS settings (
    id INT PRIMARY KEY DEFAULT 1,
    data JSONB NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT timezone('utc', now()),
    CONSTRAINT single_row CHECK (id = 1)
);
CREATE TABLE IF NOT EXISTS kitchenorders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ordernumber VARCHAR NOT NULL UNIQUE,
    total NUMERIC NOT NULL,
    ordertype VARCHAR NOT NULL,
    tablenumber VARCHAR,
    customername VARCHAR,
    paymentmethod VARCHAR NOT NULL,
    status VARCHAR NOT NULL DEFAULT 'pending',
    priority VARCHAR NOT NULL DEFAULT 'normal',
    createdat TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updatedat TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    estimatedtime INT,
    notes TEXT,
  items JSONB NOT NULL,
  performed_by UUID REFERENCES users(id) ON DELETE SET NULL
  );
CREATE TABLE IF NOT EXISTS salesdata (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    date DATE NOT NULL UNIQUE,
    totalorders INT NOT NULL DEFAULT 0,
    totalsales DECIMAL(10, 2) NOT NULL DEFAULT 0,
    onlineorders INT NOT NULL DEFAULT 0,
    dineinorders INT NOT NULL DEFAULT 0,
    createdat TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updatedat TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);
CREATE TABLE IF NOT EXISTS refundrequests (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    orderid VARCHAR NOT NULL,
    ordernumber VARCHAR NOT NULL,
    customername VARCHAR(255) NOT NULL,
    originalamount DECIMAL(10, 2) NOT NULL,
    refundamount DECIMAL(10, 2) NOT NULL,
    paymentmethod VARCHAR(50) NOT NULL,
    reason TEXT NOT NULL,
    authorizedby VARCHAR(255) NOT NULL,
    additionalnotes TEXT,
    status VARCHAR(50) NOT NULL DEFAULT 'pending',
    requestedby VARCHAR(255) NOT NULL,
    requestedat TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    approvedby VARCHAR(255),
    approvedat TIMESTAMP WITH TIME ZONE,
    completedat TIMESTAMP WITH TIME ZONE,
    refundmethod VARCHAR(50),
    transactionid VARCHAR(255)
);
CREATE INDEX IF NOT EXISTS idx_refundrequests_status ON refundrequests(status);
CREATE INDEX IF NOT EXISTS idx_refundrequests_requestedat ON refundrequests(requestedat);
CREATE INDEX IF NOT EXISTS idx_refundrequests_ordernumber ON refundrequests(ordernumber);
CREATE INDEX IF NOT EXISTS idx_refundrequests_orderid ON refundrequests(orderid);

CREATE TABLE IF NOT EXISTS refund_audit_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    refund_id UUID REFERENCES refundrequests(id) ON DELETE CASCADE,
    action VARCHAR(50) NOT NULL,
    actor VARCHAR(255),
    message TEXT,
    metadata JSONB,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_refund_audit_logs_refund_id ON refund_audit_logs(refund_id);
CREATE INDEX IF NOT EXISTS idx_refund_audit_logs_created_at ON refund_audit_logs(created_at);

-- 10. Recurring compensation and generated payroll records
CREATE TABLE IF NOT EXISTS compensation_profiles (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    staff_profile_id UUID NOT NULL REFERENCES staff_profiles(id) ON DELETE CASCADE,
    pay_frequency VARCHAR(20) NOT NULL DEFAULT 'monthly',
    base_amount DECIMAL(12, 2) NOT NULL CHECK (base_amount >= 0),
    allowances DECIMAL(12, 2) NOT NULL DEFAULT 0 CHECK (allowances >= 0),
    default_deductions DECIMAL(12, 2) NOT NULL DEFAULT 0 CHECK (default_deductions >= 0),
    currency VARCHAR(3) NOT NULL DEFAULT 'GHS',
    effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (staff_profile_id, is_active)
);
CREATE TABLE IF NOT EXISTS payroll_records (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    compensation_profile_id UUID REFERENCES compensation_profiles(id) ON DELETE SET NULL,
    staff_profile_id UUID NOT NULL REFERENCES staff_profiles(id) ON DELETE CASCADE,
    pay_period_start DATE NOT NULL,
    pay_period_end DATE NOT NULL,
    gross_amount DECIMAL(12, 2) NOT NULL CHECK (gross_amount >= 0),
    deductions DECIMAL(12, 2) NOT NULL DEFAULT 0 CHECK (deductions >= 0),
    net_amount DECIMAL(12, 2) NOT NULL CHECK (net_amount >= 0),
    status VARCHAR(20) NOT NULL DEFAULT 'draft',
    idempotency_key VARCHAR(255) NOT NULL UNIQUE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (pay_period_end >= pay_period_start)
);
CREATE INDEX IF NOT EXISTS idx_payroll_records_period ON payroll_records(pay_period_start, pay_period_end);
CREATE INDEX IF NOT EXISTS idx_payroll_records_staff ON payroll_records(staff_profile_id);


-- Canonical Financial Ledger (Enterprise Single Source of Truth for Money Movement)
CREATE TABLE IF NOT EXISTS canonical_financial_ledger (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_key VARCHAR(255) UNIQUE NOT NULL,
    amount DECIMAL(12, 2) NOT NULL,
    currency VARCHAR(10) DEFAULT 'GHS',
    direction VARCHAR(10) NOT NULL CHECK (direction IN ('credit', 'debit')),
    status VARCHAR(50) NOT NULL DEFAULT 'posted',
    source VARCHAR(100) NOT NULL,
    payment_method VARCHAR(50),
    entity_type VARCHAR(100),
    entity_id VARCHAR(255),
    original_entry_id VARCHAR(255),
    journal_type VARCHAR(50) DEFAULT 'operational',
    source_event_id VARCHAR(255),
    metadata JSONB DEFAULT '{}'::jsonb,
    occurred_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_canonical_financial_ledger_event_key ON canonical_financial_ledger(event_key);
CREATE INDEX IF NOT EXISTS idx_canonical_financial_ledger_occurred_at ON canonical_financial_ledger(occurred_at);
CREATE INDEX IF NOT EXISTS idx_canonical_financial_ledger_source ON canonical_financial_ledger(source);
CREATE INDEX IF NOT EXISTS idx_canonical_financial_ledger_entity ON canonical_financial_ledger(entity_type, entity_id);

-- Inventory Unit of Measure (UOM) Conversions
CREATE TABLE IF NOT EXISTS inventory_item_uoms (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    inventory_id UUID NOT NULL,
    purchase_unit VARCHAR(50) NOT NULL,
    base_unit VARCHAR(50) NOT NULL,
    conversion_factor_to_base DECIMAL(12, 4) NOT NULL DEFAULT 1,
    density_g_per_ml DECIMAL(10, 4),
    yield_factor DECIMAL(10, 4) NOT NULL DEFAULT 1,
    is_active BOOLEAN NOT NULL DEFAULT true,
    effective_from TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    effective_to TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_inventory_item_uoms_active ON inventory_item_uoms(inventory_id, purchase_unit, is_active);

-- Inventory Movement Ledger (Real-Time Stock Audits)
CREATE TABLE IF NOT EXISTS inventory_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    inventory_id UUID NOT NULL,
    menu_item_id UUID,
    quantity_delta DECIMAL(12, 4) NOT NULL,
    movement_type VARCHAR(50) NOT NULL,
    source_type VARCHAR(50) NOT NULL,
    source_id VARCHAR(255),
    order_id VARCHAR(255),
    reason TEXT,
    actor_id UUID,
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_inventory_id ON inventory_movements(inventory_id);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_created_at ON inventory_movements(created_at);

-- Inventory Events & Top-up Audits
CREATE TABLE IF NOT EXISTS inventory_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    inventory_id UUID NOT NULL,
    event_type VARCHAR(50) NOT NULL,
    quantity_before DECIMAL(12, 4) NOT NULL,
    quantity_delta DECIMAL(12, 4) NOT NULL,
    quantity_after DECIMAL(12, 4) NOT NULL,
    purchase_packaging_price_before DECIMAL(12, 2),
    purchase_packaging_price_after DECIMAL(12, 2),
    cost_per_item_before DECIMAL(12, 4),
    cost_per_item_after DECIMAL(12, 4),
    reason TEXT,
    staff_id UUID,
    staff_name VARCHAR(255),
    staff_role VARCHAR(50),
    correlation_id VARCHAR(255),
    idempotency_key VARCHAR(255),
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_inventory_events_inventory_id ON inventory_events(inventory_id);
CREATE INDEX IF NOT EXISTS idx_inventory_events_created_at ON inventory_events(created_at);

-- Unified Blob Storage Table
CREATE TABLE IF NOT EXISTS blobs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    pathname VARCHAR(512) UNIQUE NOT NULL,
    content_type VARCHAR(100) NOT NULL,
    size INTEGER NOT NULL,
    data BYTEA NOT NULL,
    url TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_blobs_pathname ON blobs(pathname);

-- Software Updates & Release Notes Table
CREATE TABLE IF NOT EXISTS software_updates (
    id VARCHAR(100) PRIMARY KEY,
    version VARCHAR(50) NOT NULL,
    build VARCHAR(100) NOT NULL,
    title VARCHAR(255) NOT NULL,
    description TEXT,
    type VARCHAR(50) NOT NULL DEFAULT 'feature',
    is_critical BOOLEAN NOT NULL DEFAULT FALSE,
    details JSONB NOT NULL DEFAULT '[]'::jsonb,
    source VARCHAR(100) DEFAULT 'production',
    release_date TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_software_updates_version ON software_updates(version);
CREATE INDEX IF NOT EXISTS idx_software_updates_release_date ON software_updates(release_date DESC);

-- Operational Outbox (Transactional Event Relay)
CREATE TABLE IF NOT EXISTS operational_outbox (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_type VARCHAR(100) NOT NULL,
    aggregate_type VARCHAR(100) NOT NULL,
    aggregate_id VARCHAR(255) NOT NULL,
    idempotency_key VARCHAR(255) UNIQUE NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    status VARCHAR(50) NOT NULL DEFAULT 'pending',
    attempts INT NOT NULL DEFAULT 0,
    available_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    processed_at TIMESTAMP WITH TIME ZONE,
    last_error TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_operational_outbox_idempotency_key ON operational_outbox(idempotency_key);
CREATE INDEX IF NOT EXISTS idx_operational_outbox_status_available ON operational_outbox(status, available_at);

-- Hotel & Property Receipts Table
CREATE TABLE IF NOT EXISTS hotel_receipts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    reservation_id UUID NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    folio_id UUID REFERENCES guest_folios(id) ON DELETE SET NULL,
    order_id VARCHAR(255) NOT NULL,
    order_number VARCHAR(255) NOT NULL,
    receipt_type VARCHAR(50) NOT NULL,
    version INT NOT NULL DEFAULT 1,
    snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    download_pathname TEXT,
    print_status VARCHAR(50) NOT NULL DEFAULT 'ready',
    print_error TEXT,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_hotel_receipts_reservation ON hotel_receipts(reservation_id);
CREATE INDEX IF NOT EXISTS idx_hotel_receipts_order ON hotel_receipts(order_id);
CREATE INDEX IF NOT EXISTS idx_hotel_receipts_type ON hotel_receipts(receipt_type);

