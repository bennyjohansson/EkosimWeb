const { isCompanyParameter } = require('../DBConnection');

function parseValue(value) {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    if (typeof value === 'string' && value.trim() === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function fail(res, status, error) {
    return res.status(status).json({ message: 'error', error });
}

function failWrite(res, error) {
    console.error('PostgreSQL simulation write failed:', error.message);
    // Class 22: PostgreSQL rejected the value itself (type, range or length).
    if (typeof error.code === 'string' && error.code.startsWith('22')) {
        return fail(res, 400, 'Value not accepted for this parameter');
    }
    return fail(res, 503, 'Simulation database unavailable; the change was not saved');
}

/**
 * Register the simulation write routes. Authentication and country access are
 * enforced by the /ekosim mounts; requireWriteAccess rejects read-only users.
 */
function registerSimulationWrites(app, { writer, requireWriteAccess }) {
    app.put('/ekosim/put/:myCountry', requireWriteAccess, async (req, res) => {
        const { PARAMETER: parameter, VALUE: rawValue } = req.body || {};
        const value = parseValue(rawValue);
        if (typeof parameter !== 'string' || !parameter.trim()) return fail(res, 400, 'Provide parameter');
        if (value === null) return fail(res, 400, 'Provide a numeric value');

        try {
            await writer.insertParameterPG(req.params.myCountry, parameter, value);
        } catch (error) {
            return failWrite(res, error);
        }
        res.json({ message: 'success', data: `Parameter ${parameter} updated to value ${value} in PostgreSQL` });
    });

    app.put('/ekosim/putCompanyParameter/:myCountry', requireWriteAccess, async (req, res) => {
        const { PARAMETER: parameter, VALUE: rawValue } = req.body || {};
        const company = req.query.myCompany;
        const value = parseValue(rawValue);
        if (!isCompanyParameter(parameter)) return fail(res, 400, 'Unknown company parameter');
        if (typeof company !== 'string' || !company) return fail(res, 400, 'Provide company');
        if (value === null) return fail(res, 400, 'Provide a numeric value');

        let updated;
        try {
            updated = await writer.insertCompanyParameterPG(req.params.myCountry, company, parameter, value);
        } catch (error) {
            return failWrite(res, error);
        }
        if (!updated) return fail(res, 404, 'No matching company data; nothing was changed');
        // The web client reads this route's success response as plain text.
        res.type('text/plain').send(
            `Company parameter ${parameter} updated to value ${value} for ${company} in PostgreSQL`);
    });
}

module.exports = { registerSimulationWrites };
