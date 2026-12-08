module.exports = (sequelize, DataTypes) =>
  sequelize.define("AuditLog", {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    occurred_at: DataTypes.DATE,
    actor_id: DataTypes.UUID,
    actor_name: DataTypes.TEXT,
    request: DataTypes.TEXT,
    action: DataTypes.TEXT,
    resource: DataTypes.TEXT,
    record_id: DataTypes.TEXT,
    record_label: DataTypes.TEXT,
    changed_fields: DataTypes.ARRAY(DataTypes.TEXT),
    before_data: DataTypes.JSONB,
    after_data: DataTypes.JSONB,
  }, {
    tableName: "audit_logs",
    timestamps: false,
  });
