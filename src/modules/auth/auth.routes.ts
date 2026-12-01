import { Router, type RequestHandler } from "express";
import { env } from "../../shared/env";
import { internalKeyMiddleware } from "../../shared/middleware/internal-key";
import { authController } from "./auth.controller";

// Conta nova é criada pela equipe Convexa, com a chave interna. Cadastro aberto
// ao público só quando PUBLIC_SIGNUP_ENABLED=true.
const signupAccess: RequestHandler = (req, res, next) =>
  env.PUBLIC_SIGNUP_ENABLED === "true"
    ? next()
    : internalKeyMiddleware(req, res, next);

export const authPublicRoutes = Router();

authPublicRoutes.post("/register", signupAccess, authController.register);
authPublicRoutes.post("/login", authController.login);
authPublicRoutes.post("/refresh", authController.refresh);
authPublicRoutes.post("/forgot-password", authController.forgotPassword);
authPublicRoutes.post("/reset-password", authController.resetPassword);

export const authPrivateRoutes = Router();

authPrivateRoutes.get("/me", authController.me);
authPrivateRoutes.post("/logout", authController.logout);
