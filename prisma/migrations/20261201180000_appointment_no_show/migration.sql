-- Cliente não compareceu: fica registrado e sai da previsão de faturamento.
ALTER TYPE "AppointmentStatus" ADD VALUE 'NO_SHOW';
