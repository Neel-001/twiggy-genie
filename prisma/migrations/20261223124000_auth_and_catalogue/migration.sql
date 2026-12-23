-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserKind" AS ENUM ('ACCOUNT', 'EVAL');

-- CreateEnum
CREATE TYPE "SessionKind" AS ENUM ('BROWSER', 'BEARER');

-- CreateEnum
CREATE TYPE "City" AS ENUM ('Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune');

-- CreateEnum
CREATE TYPE "Diet" AS ENUM ('veg', 'jain', 'eggetarian', 'nonveg');

-- CreateEnum
CREATE TYPE "VegType" AS ENUM ('veg', 'egg', 'nonveg');

-- CreateEnum
CREATE TYPE "Allergen" AS ENUM ('peanut', 'dairy', 'gluten', 'soy', 'tree_nut', 'egg', 'shellfish');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "kind" "UserKind" NOT NULL,
    "email" VARCHAR(254),
    "passwordHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Profile" (
    "userId" UUID NOT NULL,
    "displayName" VARCHAR(100),
    "city" "City" NOT NULL,
    "address" VARCHAR(300),
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "diet" "Diet" NOT NULL,
    "allergens" "Allergen"[],
    "budgetPaise" INTEGER NOT NULL,
    "consentVersion" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Profile_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "Session" (
    "tokenDigest" CHAR(64) NOT NULL,
    "kind" "SessionKind" NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "Session_pkey" PRIMARY KEY ("tokenDigest")
);

-- CreateTable
CREATE TABLE "Restaurant" (
    "id" VARCHAR(4) NOT NULL,
    "name" TEXT NOT NULL,
    "city" "City" NOT NULL,
    "cuisine" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "rating" DOUBLE PRECISION NOT NULL,
    "openHours" TEXT NOT NULL,
    "isOpen" BOOLEAN NOT NULL,
    "priceBand" INTEGER NOT NULL,

    CONSTRAINT "Restaurant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Dish" (
    "id" VARCHAR(5) NOT NULL,
    "restaurantId" VARCHAR(4) NOT NULL,
    "name" TEXT NOT NULL,
    "vegType" "VegType" NOT NULL,
    "jainFriendly" BOOLEAN NOT NULL,
    "spiceLevel" INTEGER NOT NULL,
    "allergens" "Allergen"[],
    "pricePaise" INTEGER NOT NULL,
    "prepMinutes" INTEGER NOT NULL,
    "rating" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "Dish_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Cart" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "restaurantId" VARCHAR(4),
    "version" INTEGER NOT NULL DEFAULT 1,
    "constraints" JSONB NOT NULL DEFAULT '{}',
    "validationIssues" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Cart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CartItem" (
    "cartId" UUID NOT NULL,
    "dishId" VARCHAR(5) NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "CartItem_pkey" PRIMARY KEY ("cartId","dishId")
);

-- CreateTable
CREATE TABLE "Confirmation" (
    "id" VARCHAR(64) NOT NULL,
    "userId" UUID NOT NULL,
    "cartId" UUID NOT NULL,
    "cartVersion" INTEGER NOT NULL,
    "profileVersion" INTEGER NOT NULL,
    "totalPaise" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "invalidatedAt" TIMESTAMP(3),
    "consumedAt" TIMESTAMP(3),
    "highValueDigest" CHAR(64),
    "highValueExpiresAt" TIMESTAMP(3),

    CONSTRAINT "Confirmation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "restaurantId" VARCHAR(4) NOT NULL,
    "confirmationId" VARCHAR(64) NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'PLACED',
    "totalPaise" INTEGER NOT NULL,
    "etaMinutes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderItem" (
    "orderId" UUID NOT NULL,
    "dishId" VARCHAR(5) NOT NULL,
    "dishName" TEXT NOT NULL,
    "unitPricePaise" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "vegType" "VegType" NOT NULL,
    "jainFriendly" BOOLEAN NOT NULL,
    "allergens" "Allergen"[],

    CONSTRAINT "OrderItem_pkey" PRIMARY KEY ("orderId","dishId")
);

-- CreateTable
CREATE TABLE "OrderStatusEvent" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "status" "OrderStatus" NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderStatusEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "Session_userId_kind_idx" ON "Session"("userId", "kind");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- CreateIndex
CREATE INDEX "Restaurant_city_isOpen_cuisine_rating_idx" ON "Restaurant"("city", "isOpen", "cuisine", "rating");

-- CreateIndex
CREATE INDEX "Dish_restaurantId_vegType_pricePaise_idx" ON "Dish"("restaurantId", "vegType", "pricePaise");

-- CreateIndex
CREATE UNIQUE INDEX "Cart_userId_key" ON "Cart"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Cart_id_userId_key" ON "Cart"("id", "userId");

-- CreateIndex
CREATE INDEX "Confirmation_cartId_expiresAt_idx" ON "Confirmation"("cartId", "expiresAt");

-- CreateIndex
CREATE INDEX "Confirmation_userId_invalidatedAt_consumedAt_idx" ON "Confirmation"("userId", "invalidatedAt", "consumedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Confirmation_id_userId_key" ON "Confirmation"("id", "userId");

-- CreateIndex
CREATE INDEX "Order_userId_createdAt_idx" ON "Order"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Order_status_createdAt_idx" ON "Order"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Order_confirmationId_userId_key" ON "Order"("confirmationId", "userId");

-- CreateIndex
CREATE INDEX "OrderStatusEvent_orderId_occurredAt_idx" ON "OrderStatusEvent"("orderId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "OrderStatusEvent_orderId_status_key" ON "OrderStatusEvent"("orderId", "status");

-- AddForeignKey
ALTER TABLE "Profile" ADD CONSTRAINT "Profile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dish" ADD CONSTRAINT "Dish_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_cartId_fkey" FOREIGN KEY ("cartId") REFERENCES "Cart"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_dishId_fkey" FOREIGN KEY ("dishId") REFERENCES "Dish"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Confirmation" ADD CONSTRAINT "Confirmation_cartId_userId_fkey" FOREIGN KEY ("cartId", "userId") REFERENCES "Cart"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_confirmationId_userId_fkey" FOREIGN KEY ("confirmationId", "userId") REFERENCES "Confirmation"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderStatusEvent" ADD CONSTRAINT "OrderStatusEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Invariants that Prisma's schema language does not express.
ALTER TABLE "User" ADD CONSTRAINT "User_credentials_check" CHECK (
  ("kind" = 'ACCOUNT' AND "email" IS NOT NULL AND "email" = lower(btrim("email")) AND "passwordHash" IS NOT NULL)
  OR ("kind" = 'EVAL' AND "email" IS NULL AND "passwordHash" IS NULL)
);
ALTER TABLE "Profile"
  ALTER COLUMN "allergens" SET NOT NULL,
  ADD CONSTRAINT "Profile_budget_version_check" CHECK ("budgetPaise" BETWEEN 0 AND 10000000 AND "consentVersion" >= 1),
  ADD CONSTRAINT "Profile_location_check" CHECK (
    ("latitude" IS NULL AND "longitude" IS NULL)
    OR ("latitude" IS NOT NULL AND "longitude" IS NOT NULL AND "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180)
  );
ALTER TABLE "Session" ADD CONSTRAINT "Session_expiration_check" CHECK ("expiresAt" > "createdAt");
ALTER TABLE "Restaurant" ADD CONSTRAINT "Restaurant_catalogue_check" CHECK (
  id ~ '^R[0-9]{3}$' AND "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180
  AND "rating" BETWEEN 0 AND 5 AND "priceBand" BETWEEN 1 AND 4
);
ALTER TABLE "Dish"
  ALTER COLUMN "allergens" SET NOT NULL,
  ADD CONSTRAINT "Dish_catalogue_check" CHECK (
    id ~ '^D[0-9]{4}$' AND "spiceLevel" BETWEEN 0 AND 5 AND "pricePaise" > 0
    AND "prepMinutes" > 0 AND "rating" BETWEEN 0 AND 5
    AND (NOT "jainFriendly" OR "vegType" = 'veg')
  );
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_version_check" CHECK ("version" >= 1);
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_quantity_check" CHECK ("quantity" BETWEEN 1 AND 99);
ALTER TABLE "Confirmation" ADD CONSTRAINT "Confirmation_snapshot_check" CHECK (
  "cartVersion" >= 1 AND "profileVersion" >= 1 AND "totalPaise" >= 0 AND "expiresAt" > "createdAt"
  AND (("highValueDigest" IS NULL) = ("highValueExpiresAt" IS NULL))
);
ALTER TABLE "Order" ADD CONSTRAINT "Order_amount_eta_check" CHECK ("totalPaise" >= 0 AND "etaMinutes" >= 0);
ALTER TABLE "OrderItem"
  ALTER COLUMN "allergens" SET NOT NULL,
  ADD CONSTRAINT "OrderItem_quantity_price_check" CHECK ("quantity" BETWEEN 1 AND 99 AND "unitPricePaise" > 0);
