/* Настройка Vitest: после каждого теста компонентов — чистый документ. */
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

afterEach(() => cleanup());
