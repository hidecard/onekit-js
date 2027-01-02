function createForm(initialValues, validator) {
    let initial = { ...initialValues };
    const listeners = new Set();
    const state = {
        values: { ...initialValues },
        errors: {},
        touched: {},
        submitting: false,
        valid: true,
    };
    const notify = () => {
        for (const listener of listeners)
            listener(state);
    };
    const validate = async () => {
        const errors = validator ? await validator(state.values) : {};
        state.errors = errors;
        state.valid = Object.keys(errors).length === 0;
        notify();
        return state.valid;
    };
    return {
        state,
        setField(field, value) {
            state.values = { ...state.values, [field]: value };
            notify();
        },
        touch(field) {
            state.touched = { ...state.touched, [field]: true };
            notify();
        },
        validate,
        async submit(handler) {
            if (!(await validate()))
                return false;
            state.submitting = true;
            notify();
            try {
                await handler(state.values);
                return true;
            }
            finally {
                state.submitting = false;
                notify();
            }
        },
        reset(values = initial) {
            initial = { ...values };
            state.values = { ...values };
            state.errors = {};
            state.touched = {};
            state.submitting = false;
            state.valid = true;
            notify();
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
    };
}

export { createForm };
//# sourceMappingURL=forms.js.map
