const request = require("supertest");
const jwt = require("jsonwebtoken");
const { setupTestApp } = require("./helpers");

describe("Stage 4: Auth, /health, /config", () => {
  let ctx;

  beforeAll(async () => {
    ctx = await setupTestApp({ deployContract: true });
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  test("registers an INDIVIDUAL user and never returns passwordHash", async () => {
    const res = await request(ctx.app).post("/api/v1/auth/register").send({
      name: "Neha Test",
      email: "NEHA@Example.com",
      password: "Password#123",
      role: "INDIVIDUAL",
    });
    expect(res.status).toBe(201);
    expect(res.body.token).toBeTruthy();
    expect(res.body.user.email).toBe("neha@example.com");
    expect(res.body.user.role).toBe("INDIVIDUAL");
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  test("registers an ORGANISATION user and requires organisationName", async () => {
    const bad = await request(ctx.app).post("/api/v1/auth/register").send({
      name: "Org Admin",
      email: "org1@example.com",
      password: "Password#123",
      role: "ORGANISATION",
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("BAD_REQUEST");

    const ok = await request(ctx.app).post("/api/v1/auth/register").send({
      name: "Org Admin",
      email: "org1@example.com",
      password: "Password#123",
      role: "ORGANISATION",
      organisationName: "Nova Labs Ltd",
    });
    expect(ok.status).toBe(201);
    expect(ok.body.user.organisationName).toBe("Nova Labs Ltd");
  });

  test("rejects duplicate email with 409 EXISTS", async () => {
    const res = await request(ctx.app).post("/api/v1/auth/register").send({
      name: "Dup User",
      email: "alice@example.com",
      password: "Password#123",
      role: "INDIVIDUAL",
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("EXISTS");
  });

  test("rejects PAO role on public registration", async () => {
    const res = await request(ctx.app).post("/api/v1/auth/register").send({
      name: "Fake PAO",
      email: "fakepao@example.com",
      password: "Password#123",
      role: "PAO",
    });
    expect(res.status).toBe(400);
  });

  test("rejects short password (< 8 chars)", async () => {
    const res = await request(ctx.app).post("/api/v1/auth/register").send({
      name: "Short Pw",
      email: "short@example.com",
      password: "short",
      role: "INDIVIDUAL",
    });
    expect(res.status).toBe(400);
  });

  test("logs in valid seeded users and rejects bad login with 401 BAD_LOGIN", async () => {
    const ok = await request(ctx.app)
      .post("/api/v1/auth/login")
      .send({ email: "alice@example.com", password: "Demo#12345" });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();
    expect(ok.body.user.passwordHash).toBeUndefined();

    const bad = await request(ctx.app)
      .post("/api/v1/auth/login")
      .send({ email: "alice@example.com", password: "WrongPassword" });
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe("BAD_LOGIN");
  });

  test("GET /auth/me validates missing, invalid and expired JWTs", async () => {
    const noTok = await request(ctx.app).get("/api/v1/auth/me");
    expect(noTok.status).toBe(401);
    expect(noTok.body.error.code).toBe("NO_TOKEN");

    const badTok = await request(ctx.app)
      .get("/api/v1/auth/me")
      .set("Authorization", "Bearer not-a-jwt");
    expect(badTok.status).toBe(401);
    expect(badTok.body.error.code).toBe("BAD_TOKEN");

    const expired = jwt.sign({ sub: "000000000000000000000001", role: "INDIVIDUAL" }, ctx.config.jwtSecret, {
      expiresIn: -10,
    });
    const expRes = await request(ctx.app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${expired}`);
    expect(expRes.status).toBe(401);
    expect(expRes.body.error.code).toBe("BAD_TOKEN");

    const token = await ctx.login("pao@patentoffice.test", "PaoPass#123");
    const me = await request(ctx.app).get("/api/v1/auth/me").set("Authorization", `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.role).toBe("PAO");
    expect(me.body.user.passwordHash).toBeUndefined();
  });

  test("GET /health and GET /config return expected status fields", async () => {
    const health = await request(ctx.app).get("/api/v1/health");
    expect(health.status).toBe(200);
    expect(health.body).toEqual({
      backend: "ok",
      mongo: "ok",
      chain: "ok",
      similarity: "ok",
    });

    const cfg = await request(ctx.app).get("/api/v1/config");
    expect(cfg.status).toBe(200);
    expect(cfg.body.threshold).toBe(0.4);
    expect(cfg.body.contractAddress).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(cfg.body.paoAddress).toBe(ctx.config.paoAddress);
    expect(cfg.body.chainId).toBe(31337);
    expect(cfg.body.demoMode).toBe(true);
  });
});
