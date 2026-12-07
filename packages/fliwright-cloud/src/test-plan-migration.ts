import type { DatabaseSync } from 'node:sqlite';

export function migrateTestPlans(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS test_plans(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE);
    CREATE INDEX IF NOT EXISTS test_plans_project ON test_plans(project_id);
    CREATE TABLE IF NOT EXISTS test_plan_revisions(plan_id TEXT NOT NULL REFERENCES test_plans(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(plan_id,revision));
    CREATE TABLE IF NOT EXISTS regression_sets(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE);
    CREATE INDEX IF NOT EXISTS regression_sets_project ON regression_sets(project_id);
    CREATE TABLE IF NOT EXISTS regression_set_revisions(set_id TEXT NOT NULL REFERENCES regression_sets(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(set_id,revision));
    CREATE TABLE IF NOT EXISTS test_cycles(id TEXT PRIMARY KEY, plan_id TEXT NOT NULL, revision INTEGER NOT NULL,
      data TEXT NOT NULL, FOREIGN KEY(plan_id,revision) REFERENCES test_plan_revisions(plan_id,revision) ON DELETE CASCADE);
    CREATE INDEX IF NOT EXISTS test_cycles_plan ON test_cycles(plan_id);
    CREATE TABLE IF NOT EXISTS test_cycle_results(seq INTEGER PRIMARY KEY, cycle_id TEXT NOT NULL REFERENCES test_cycles(id) ON DELETE CASCADE,
      check_id TEXT NOT NULL, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS test_cycle_results_check ON test_cycle_results(cycle_id,check_id,seq);
    CREATE TABLE IF NOT EXISTS test_plan_reports(id TEXT PRIMARY KEY, cycle_id TEXT NOT NULL REFERENCES test_cycles(id) ON DELETE CASCADE,
      data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS test_plan_reports_cycle ON test_plan_reports(cycle_id);
    CREATE TABLE IF NOT EXISTS test_plan_reviews(seq INTEGER PRIMARY KEY, report_id TEXT NOT NULL REFERENCES test_plan_reports(id) ON DELETE CASCADE,
      data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS test_plan_reviews_report ON test_plan_reviews(report_id);
    CREATE TABLE IF NOT EXISTS test_plan_commands(actor TEXT NOT NULL, scope TEXT NOT NULL, idem TEXT NOT NULL,
      fingerprint TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(actor,scope,idem));
    PRAGMA user_version=10;
  `);
}
