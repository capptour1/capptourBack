// Valores permitidos de motivo_revocacion (varchar(20)). Se validan solo aquí:
// sin ENUM ni CHECK en PostgreSQL. 'password' queda fuera de la Fase 1.
export const MOTIVOS_REVOCACION = ['logout', 'reuse', 'all'];

export default (sequelize, DataTypes) => {
    const Sesiones = sequelize.define('Sesiones', {
        // id es el sid de la sesión.
        id: {
            type: DataTypes.INTEGER,
            allowNull: false,
            primaryKey: true,
            autoIncrement: true,
        },
        id_usuario: {
            type: DataTypes.INTEGER,
            allowNull: false,
        },
        // Hash SHA-256 del refresh token vigente. Se conserva el nombre físico
        // `token` (el login actual lo escribe con SQL de la misma tabla); un
        // rename físico queda para la Fase 2 junto con sus consumidores.
        refresh_token_hash: {
            type: DataTypes.TEXT,
            allowNull: false,
            field: 'token',
        },
        // Hash del refresh inmediatamente anterior (detección de reutilización).
        refresh_hash_anterior: {
            type: DataTypes.CHAR(64),
            allowNull: true,
        },
        proveedor: {
            type: DataTypes.STRING(20),
            allowNull: false,
            defaultValue: 'local',
        },
        // Solo descriptivo (user-agent). Máximo 100 caracteres.
        dispositivo: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
        // Solo informativa. No se usa para identificar ni validar la sesión.
        ip: {
            type: DataTypes.STRING(45),
            allowNull: true,
        },
        creado_en: {
            type: DataTypes.DATE,
            allowNull: true,
            defaultValue: DataTypes.NOW,
        },
        // Fin de vida de la sesión/refresh (vigencia deslizante: la renueva la Fase 2).
        expira_en: {
            type: DataTypes.DATE,
            allowNull: false,
        },
        ultimo_uso_en: {
            type: DataTypes.DATE,
            allowNull: true,
        },
        activo: {
            type: DataTypes.BOOLEAN,
            allowNull: true,
            defaultValue: true,
        },
        revocado_en: {
            type: DataTypes.DATE,
            allowNull: true,
        },
        motivo_revocacion: {
            type: DataTypes.STRING(20),
            allowNull: true,
            validate: {
                isIn: [MOTIVOS_REVOCACION],
            },
        },
    }, {
        tableName: 'sesiones',
        timestamps: false,
        underscored: true,
        freezeTableName: true,
        schema: 'auth',
    });

    Sesiones.associate = (models) => {
        models.Sesiones.belongsTo(models.Usuarios, {
            foreignKey: 'id_usuario',
            targetKey: 'id',
            as: 'usuario',
        });
    };

    return Sesiones;
};