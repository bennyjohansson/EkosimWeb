/**
 * Live simulation writes. PostgreSQL is the only live data store: nothing in
 * this file may open SQLite, and a failed write must reach the caller.
 */
const { Pool } = require('pg');
const databaseConfig = require('./config/database');

// Parameters the company write route may change, and their company_data columns.
// Column names cannot be bound as query parameters, so only these are accepted.
const COMPANY_COLUMNS = Object.freeze({
    CAPITAL: 'capital',
    STOCK: 'stock',
    CAPACITY: 'capacity',
    DEBTS: 'debts',
    PCSKILL: 'pcskill',
    PCMOT: 'pcmot',
    WAGE_CONST: 'wage_const',
    WAGE_CH: 'wage_ch',
    INVEST: 'invest',
    PBR: 'pbr',
    DECAY: 'decay',
    PROD_PARM: 'prod_parm',
    PROD_FCN: 'prod_fcn',
    PRODUCTION: 'production',
    EMPLOYEES: 'employees',
    ITEM_EFFICIENCY: 'item_efficiency',
    CAP_VS_EFF_SPLIT: 'cap_vs_eff_split'
});

function isCompanyParameter(parameter) {
    return typeof parameter === 'string' && Object.hasOwn(COMPANY_COLUMNS, parameter);
}

function createSimulationWriter(pool) {
    return {
        /** Insert or update one simulation parameter for a city. */
        async insertParameterPG(cityName, parameter, value) {
            await pool.query(
                `INSERT INTO parameters (city_name, parameter, value)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (city_name, parameter)
                 DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP`,
                [cityName, parameter, value]
            );
        },

        /**
         * Update one parameter on the latest record of a company, or of every
         * company in the city when companyName is '*'. Returns the row count.
         */
        async insertCompanyParameterPG(cityName, companyName, parameter, value) {
            if (!isCompanyParameter(parameter)) {
                throw new Error('Unknown company parameter');
            }
            const column = COMPANY_COLUMNS[parameter];
            const result = companyName === '*'
                ? await pool.query(
                    `UPDATE company_data SET ${column} = $1
                     WHERE city_name = $2
                       AND time_stamp = (SELECT MAX(time_stamp) FROM company_data WHERE city_name = $2)`,
                    [value, cityName])
                : await pool.query(
                    `UPDATE company_data SET ${column} = $1
                     WHERE city_name = $2 AND company_name = $3
                       AND time_stamp = (SELECT MAX(time_stamp) FROM company_data
                                         WHERE city_name = $2 AND company_name = $3)`,
                    [value, cityName, companyName]);
            return result.rowCount;
        }
    };
}

function createPool() {
    const pool = new Pool(databaseConfig.postgresql);
    // Without a listener, a dropped idle connection would stop the API process.
    pool.on('error', error => console.error('Simulation write connection failed:', error.message));
    return pool;
}

module.exports = { createPool, createSimulationWriter, isCompanyParameter };
