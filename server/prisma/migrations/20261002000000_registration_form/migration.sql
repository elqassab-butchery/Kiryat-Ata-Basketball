-- The club's personal registration form (טופס רישום אישי): one per child per
-- season, covering the health declaration, media consent, insurance and the
-- refund policy, signed by a parent.
ALTER TYPE "ConsentType" ADD VALUE IF NOT EXISTS 'REGISTRATION_FORM';
