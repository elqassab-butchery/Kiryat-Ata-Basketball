-- A family can name the number each child will sign in with, on the sign-up
-- form, so the club does not have to collect them one at a time afterwards.
--
-- Nullable and optional: most children will not have one, and it is only a
-- request. It becomes a real login when an admin approves the registration.
ALTER TABLE "RegistrationRequestChild" ADD COLUMN "playerPhone" TEXT;
