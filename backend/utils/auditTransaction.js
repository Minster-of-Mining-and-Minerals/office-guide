const { sequelize } = require("../models");
const { auditActor } = require("./auditContext");

async function setAuditContext(transaction, req, actor) {
  await sequelize.query("SELECT set_config('office_guide.audit_actor', $actor, true)", {
    transaction,
    bind: { actor: JSON.stringify(auditActor(req, actor)) },
  });
}

async function beginAuditTransaction(req) {
  const transaction = await sequelize.transaction();
  try {
    await setAuditContext(transaction, req);
    return transaction;
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
}

function withAuditTransaction(req, write, actor) {
  return sequelize.transaction(async (transaction) => {
    await setAuditContext(transaction, req, actor);
    return write(transaction);
  });
}

module.exports = { beginAuditTransaction, withAuditTransaction, setAuditContext };
