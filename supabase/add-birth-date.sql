-- Migration : ajout de la date de naissance sur les membres
-- À exécuter dans Supabase Dashboard > SQL Editor

alter table members add column if not exists birth_date date;
